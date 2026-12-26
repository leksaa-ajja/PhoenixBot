const { createModel } = require("../sqlite");
const { usesProdCollections } = require("../config");

module.exports = createModel(usesProdCollections ? "countingstates" : "countingstatesStaging", {
  count: 0,
  highScore: 0,
  mistakes: [],
});
