require("dotenv").config();

const { token } = require("./tools/config");
const { PhoenixClient } = require("./tools/PhoenixClient");

async function start() {
  await require("./tools/database").connect();

  const client = new PhoenixClient();
  client.once("ready", () => {
    console.log(`Custom-mode bot logged in as ${client.user.tag}.`);
  });

  await client.login(token());
}

start().catch((error) => {
  console.error("[custombot] Failed to start:", error);
  process.exitCode = 1;
});
