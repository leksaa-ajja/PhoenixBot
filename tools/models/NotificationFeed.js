const { createModel } = require("../sqlite");
const { usesProdCollections } = require("../config");

module.exports = createModel(usesProdCollections ? "notificationfeeds" : "notificationfeedsStaging", {
  guilds: [],
  seen: [],
  primed: false,
  pending: [],
  lastChecked: 0,
  errorCount: 0,
});
