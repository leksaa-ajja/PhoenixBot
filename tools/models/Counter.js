const { createModel } = require("../sqlite");
const { usesProdCollections } = require("../config");

module.exports = createModel(usesProdCollections ? "counters" : "countersStaging", { seq: 0 });
