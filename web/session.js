// Dashboard login sessions stored in SQLite. Cookie values are random and only
// their SHA-256 hashes are persisted, so a database leak does not expose sessions.
const crypto = require("node:crypto");
const { createModel } = require("../tools/sqlite");
const { dashboard, usesProdCollections } = require("../tools/config");
const discord = require("./discord");

const COOKIE = "phoenix_dash";
const STATE_COOKIE = "phoenix_dash_state";
const SESSION_DAYS = 7;
const GUILD_REFRESH_MS = 60_000;
const Session = createModel(usesProdCollections ? "dashboardsessions" : "dashboardsessionsStaging");

const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");

function parseCookies(header = "") {
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try { cookies[key] = decodeURIComponent(part.slice(index + 1).trim()); }
    catch { cookies[key] = part.slice(index + 1).trim(); }
  }
  return cookies;
}

function cookieOptions(maxAgeSeconds) {
  return ["Path=/", "HttpOnly", "SameSite=Lax", dashboard.devmode ? null : "Secure", `Max-Age=${maxAgeSeconds}`]
    .filter(Boolean).join("; ");
}

function setCookie(res, name, value, maxAgeSeconds) {
  const existing = res.getHeader("Set-Cookie") ?? [];
  const list = Array.isArray(existing) ? existing : [existing];
  res.setHeader("Set-Cookie", [...list, `${name}=${encodeURIComponent(value)}; ${cookieOptions(maxAgeSeconds)}`]);
}

function beginLogin(res, returnTo = "/dash") {
  const state = crypto.randomBytes(16).toString("hex");
  const safeReturn = typeof returnTo === "string" && /^\/(dash(\/[\w-]+)*|userdb)\/?$/.test(returnTo) ? returnTo : "/dash";
  setCookie(res, STATE_COOKIE, `${state}|${safeReturn}`, 600);
  return discord.authorizeUrl(state);
}

async function completeLogin(req, res, code, state) {
  const [expected, returnTo] = (parseCookies(req.headers.cookie)[STATE_COOKIE] ?? "").split("|");
  setCookie(res, STATE_COOKIE, "", 0);
  if (!expected || expected !== state) {
    const error = new Error("Your login link expired or was opened in a different browser. Please try again.");
    error.status = 400;
    throw error;
  }

  const tokens = await discord.exchangeCode(code);
  const [user, guilds] = await Promise.all([
    discord.userRequest(tokens.access_token, "/users/@me"),
    discord.userRequest(tokens.access_token, "/users/@me/guilds"),
  ]);
  const value = crypto.randomBytes(32).toString("hex");
  await Session.create({
    _id: hash(value),
    user: { id: user.id, username: user.username, globalName: user.global_name, avatar: user.avatar },
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    tokenExpires: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
    guilds: guilds.map(pickGuild),
    guildsFetchedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString(),
  });
  setCookie(res, COOKIE, value, SESSION_DAYS * 86_400);
  return returnTo || "/dash";
}

function pickGuild(g) {
  return { id: g.id, name: g.name, icon: g.icon, owner: g.owner, permissions: String(g.permissions) };
}

function loadSession(req, res, next) {
  const value = parseCookies(req.headers.cookie)[COOKIE];
  if (!value) {
    req.session = null;
    return next();
  }
  Session.findById(hash(value)).then((session) => {
    req.session = session && Date.parse(session.expiresAt) > Date.now() ? session : null;
    next();
  }).catch(next);
}

async function refreshGuilds(session, { force = false } = {}) {
  const fetchedAt = Date.parse(session.guildsFetchedAt || 0);
  const fresh = fetchedAt && Date.now() - fetchedAt < GUILD_REFRESH_MS;
  if (fresh && !force) return session.guilds ?? [];

  if (session.tokenExpires && Date.parse(session.tokenExpires) < Date.now() + 60_000 && session.refreshToken) {
    const tokens = await discord.refreshToken(session.refreshToken);
    session.accessToken = tokens.access_token;
    session.refreshToken = tokens.refresh_token;
    session.tokenExpires = new Date(Date.now() + tokens.expires_in * 1000).toISOString();
  }
  try {
    const guilds = await discord.userRequest(session.accessToken, "/users/@me/guilds");
    session.guilds = guilds.map(pickGuild);
    session.guildsFetchedAt = new Date().toISOString();
    session.expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
    await session.save();
  } catch (err) {
    if (err.status !== 429) throw err;
  }
  return session.guilds ?? [];
}

async function logout(req, res) {
  if (req.session) {
    await discord.revokeToken(req.session.accessToken).catch(() => undefined);
    await req.session.deleteOne().catch(() => undefined);
  }
  setCookie(res, COOKIE, "", 0);
}

module.exports = { Session, loadSession, beginLogin, completeLogin, refreshGuilds, logout, parseCookies };
