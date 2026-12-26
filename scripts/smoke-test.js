// Loads every command, listener, precondition and interaction handler without logging
// in, then builds every slash command the bot would register. Catches syntax errors,
// broken requires and invalid slash command definitions before deploying.
//
//   npm test
//
// Needs config.json to exist, but no real Discord credentials or database connection.
const path = require("path");
const fs = require("fs");

const root = path.join(__dirname, "..");
process.chdir(root);

// A placeholder is sufficient for constructing Discord REST clients during static
// loading. The smoke test never logs in or makes authenticated Discord requests.
if (!process.env.DISCORD_TOKEN) {
  process.env.DISCORD_TOKEN = "ci-smoke-test-token-not-valid";
}

// config.json is intentionally gitignored because it contains deployment-specific
// settings. CI uses the checked-in example config strictly as a test fixture.
const configPath = path.join(root, "config.json");
let generatedTestConfig = false;
if (!fs.existsSync(configPath)) {
  const examplePath = path.join(root, "example.config.json");
  if (!fs.existsSync(examplePath)) {
    console.error("Missing config.json and example.config.json; cannot run smoke tests.");
    process.exit(1);
  }
  fs.copyFileSync(examplePath, configPath);
  generatedTestConfig = true;
}
if (generatedTestConfig) {
  process.on("exit", () => {
    try { fs.unlinkSync(configPath); } catch {}
  });
}

const { SapphireClient, container } = require("@sapphire/framework");
const { GatewayIntentBits } = require("discord.js");

let failures = 0;
const fail = (what, err) => {
  failures++;
  console.error(`✗ ${what}\n  ${err?.stack ?? err}`);
};

async function main() {
  // Plain require of every JS file catches syntax errors and missing modules,
  // including folders Sapphire doesn't load here (scheduled tasks, routers).
  const folders = ["commands", "listeners", "preconditions", "interaction-handlers", "scheduled-tasks", "tools", "routers", "web"];
  const files = ["index.js", "bot.js", "server.js", "custombot.js"].map((f) => path.join(root, f));
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".js")) files.push(full);
    }
  };
  for (const folder of folders) walk(path.join(root, folder));

  const entryPoints = new Set(
    ["index.js", "bot.js", "server.js", "custombot.js", "tools/PhoenixClient.js"].map((f) => path.join(root, f)),
  );
  for (const file of files) {
    if (entryPoints.has(file)) {
      // Entry points start things when required; only check that they parse.
      try {
        new Function(fs.readFileSync(file, "utf8").replace(/^#!.*/, ""));
      }
      catch (err) {
        fail(`parse ${path.relative(root, file)}`, err);
      }
      continue;
    }
    try {
      require(file);
    }
    catch (err) {
      fail(`require ${path.relative(root, file)}`, err);
    }
  }

  // Exercise the SQLite adapter in an isolated temporary database.
  const sqlitePath = path.join(require("os").tmpdir(), `phoenixbot-smoke-${process.pid}.sqlite`);
  process.env.SQLITE_PATH = sqlitePath;
  try {
    const { createModel, close } = require("../tools/sqlite");
    const Probe = createModel(`smoke-${process.pid}`, { value: 0, items: [] });
    await Probe.updateOne({ _id: "probe" }, { $setOnInsert: { value: 1 } }, { upsert: true });
    let doc = await Probe.findById("probe");
    if (!doc || doc.value !== 1) throw new Error("SQLite upsert/read failed");
    doc.value = 2;
    await doc.save();
    await Probe.updateOne({ _id: "probe" }, { $addToSet: { items: "ok" } });
    doc = await Probe.findById("probe");
    if (doc.value !== 2 || !doc.items.includes("ok")) throw new Error("SQLite document update failed");
    if (await Probe.countDocuments({ value: 2 }) !== 1) throw new Error("SQLite count query failed");
    await Probe.deleteOne({ _id: "probe" });
    if (await Probe.countDocuments({}) !== 0) throw new Error("SQLite delete failed");
    close();
    for (const suffix of ["", "-wal", "-shm"]) {
      const file = sqlitePath + suffix;
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    delete process.env.SQLITE_PATH;
    console.log("SQLite adapter: read/write/update/delete passed.");
  } catch (err) {
    try { require("../tools/sqlite").close(); } catch {}
    fail("SQLite adapter", err);
  }

  const client = new SapphireClient({
    intents: [GatewayIntentBits.Guilds],
    baseUserDirectory: root,
    loadMessageCommandListeners: true,
  });

  // SapphireClient only registers the user directory inside login().
  client.stores.registerPath(root);
  for (const store of client.stores.values()) {
    try {
      await store.loadAll();
    }
    catch (err) {
      fail(`load store ${store.name}`, err);
    }
  }

  const commands = container.stores.get("commands");
  console.log(`Loaded ${commands.size} commands, ${container.stores.get("listeners").size} listeners.`);

  // Two commands claiming the same name or alias means one silently wins.
  const claimed = new Map();
  for (const command of commands.values()) {
    for (const name of [command.name, ...command.aliases]) {
      const key = name.toLowerCase();
      if (claimed.has(key) && claimed.get(key) !== command.name) {
        fail(`prefix name "${name}"`, `used by both ${claimed.get(key)} and ${command.name}`);
      }
      claimed.set(key, command.name);
    }
  }

  // Every precondition a command uses has to exist, or the command fails at run time.
  const preconditionStore = container.stores.get("preconditions");
  const preconditionNames = (array) => array.entries.flatMap((e) => (e.entries ? preconditionNames(e) : [e.name]));
  for (const command of commands.values()) {
    for (const name of preconditionNames(command.preconditions)) {
      if (!preconditionStore.has(name)) fail(`precondition "${name}"`, `used by ${command.name} but not loaded`);
    }
    if (command.guildOnly === false && preconditionNames(command.preconditions).includes("ClientPermissions")) {
      fail(`client permissions for ${command.name}`, "works outside servers but uses the full ClientPermissions check");
    }
  }

  const slash = new Map();
  const registered = new Set();
  for (const command of commands.values()) {
    if (!command.registerApplicationCommands) continue;
    try {
      await command.registerApplicationCommands(command.applicationCommandRegistry);
      for (const call of command.applicationCommandRegistry["apiCalls"]) {
        const data = call.builtData;
        const key = `${data.type ?? 1}:${data.name}`;
        if (slash.has(key)) throw new Error(`Duplicate application command name "${data.name}"`);
        slash.set(key, data);
        registered.add(command.name);
      }
    }
    catch (err) {
      fail(`register slash command for ${command.name}`, err);
    }
  }

  const tree = [...slash.values()]
    .filter((d) => (d.type ?? 1) === 1)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((d) => {
      const subs = (d.options ?? []).filter((o) => o.type === 1 || o.type === 2).map((o) => o.name);
      return `/${d.name}${subs.length ? ` (${subs.join(", ")})` : ""}`;
    });
  console.log(`Slash commands (${tree.length}):\n  ${tree.join("\n  ")}`);
  const menus = [...slash.values()].filter((d) => d.type === 2 || d.type === 3).map((d) => d.name);
  if (menus.length) console.log(`Context menus: ${menus.join(", ")}`);

  const prefixOnly = [...commands.values()]
    .filter((c) => c.messageRun && !registered.has(c.name) && !c.slash?.group)
    .map((c) => c.name);
  console.log(`Prefix-only commands: ${prefixOnly.join(", ") || "none"}`);

  try {
    const catalog = require("../tools/commandCatalog").buildCatalog();
    if (!catalog?.commands.length) throw new Error("The command list for the website is empty.");
    JSON.stringify(catalog);
    console.log(`Website command list: ${catalog.commands.length} commands in ${catalog.categories.length} categories.`);
  }
  catch (err) {
    fail("website command list", err);
  }

  if (!fs.existsSync(path.join(root, "frontend/dist/index.html"))) {
    fail("website build", "frontend/dist/index.html is missing. Run `npm run build:web`.");
  }

  if (failures) {
    console.error(`\n${failures} problem(s) found.`);
    process.exit(1);
  }
  console.log("\nAll good.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
