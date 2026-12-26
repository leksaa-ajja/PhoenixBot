// Dashboard login sessions.
//
// The old dashboard matched logins by IP address + hostname, so anyone sharing an IP
// (same house, school, VPN, mobile carrier) could end up in someone else's session.
// Sessions are now random tokens in an HttpOnly cookie, stored (hashed) in MongoDB so
// they survive restarts and work across processes.
const crypto = require("crypto");
const { createModel } = require("../tools/sqlite");
const { dashboard, usesProdCollections } = require("../tools/config");
const discord = require("./discord");

const COOKIE = "phoenix_dash";
const STATE_COOKIE = "phoenix_dash_state";
const SESSION_DAYS = 7;
const GUILD_REFRESH_MS = 60_000;

const Session = createModel(usesProdCollections ? "dashboardsessions" : "dashboardsessionsStaging");
