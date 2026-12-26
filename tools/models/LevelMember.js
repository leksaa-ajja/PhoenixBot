const { createModel } = require("../sqlite");
const { usesProdCollections } = require("../config");

module.exports = createModel(usesProdCollections ? "levelmembers" : "levelmembersStaging", {
  xp: 0,
  level: 0,
});
