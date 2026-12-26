const { createModel } = require("./sqlite");
const config = require("../config.json");

const userSettings = createModel("userdb", {
  reportedServers: [],
  afk: { mentions: [] },
});

if (config.userdb.global) {
  module.exports = userSettings;
}
