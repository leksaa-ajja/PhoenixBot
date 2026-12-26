const { createModel } = require("../sqlite");
const { usesProdCollections } = require("../config");

module.exports = createModel(usesProdCollections ? "dashboardaudits" : "dashboardauditsStaging", {
  changes: [],
  createdAt: () => new Date().toISOString(),
});
