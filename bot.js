// Entry point for a single bot cluster. Spawned by index.js through the
// discord-hybrid-sharding ClusterManager (or directly in custom mode).
require("dotenv").config();

const { fork } = require("child_process");
const { botmode, settings, token } = require("./tools/config");

if (botmode === "custom") {
  // Custom mode now runs one bot using the same DISCORD_TOKEN contract.
  // The old custombots.json multi-token launcher is intentionally retired.
  const child = fork(`${__dirname}/custombot.js`, {
    stdio: "inherit",
    env: process.env,
  });
  child.on("exit", (code, signal) => {
    if (signal) console.error(`[custombot] Child exited from signal ${signal}.`);
    else if (code !== 0) console.error(`[custombot] Child exited with code ${code}.`);
  });
}
else {
  require("./tools/database").connect();
  const { PhoenixClient } = require("./tools/PhoenixClient");
  const client = new PhoenixClient();

  client.cluster.on("ready", (cluster) => {
    // The website and dashboard live on cluster 0 so they can use the bot client directly.
    if (settings.process.dashboard === true && cluster.id === 0) require("./server");
    console.log(`Cluster ${cluster.id} is ready.`);
  });

  client.login(token());
}
