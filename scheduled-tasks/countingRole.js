const { removeMistakeRole } = require("../tools/counting");
async function run(client, payload) { return removeMistakeRole(client, payload); }
module.exports = { run };
