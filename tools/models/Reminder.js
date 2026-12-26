const { createModel } = require("../sqlite");
const { usesProdCollections } = require("../config");

module.exports = createModel(usesProdCollections ? "reminders" : "remindersStaging", {
  dm: false,
  createdAt: () => new Date().toISOString(),
});
