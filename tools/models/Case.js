const { createModel } = require("../sqlite");
const Counter = require("./Counter");
const { usesProdCollections } = require("../config");

const Case = createModel(usesProdCollections ? "cases" : "casesStaging", {
  expiretime: 0,
  expired: false,
  hidden: false,
  creationDate: () => Math.round(Date.now() / 1000),
});

/** Reserve the next case number for a server. */
Case.nextCaseId = async function(guildId) {
  const key = `case:${guildId}`;
  const counter = await Counter.findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 } },
    { upsert: true, new: true },
  );
  if (counter.seq !== 1) return counter.seq;

  const last = await this.findOne({ guildId }).sort({ caseId: -1 }).select("caseId").lean();
  if (!last) return 1;
  const fixed = await Counter.findOneAndUpdate(
    { _id: key },
    { $max: { seq: last.caseId + 1 } },
    { new: true },
  );
  return fixed.seq;
};

Case.open = async function(guildId, data) {
  const caseId = await this.nextCaseId(guildId);
  return this.create({ ...data, guildId, caseId });
};

Case.findCase = function(guildId, caseId) {
  return this.findOne({ guildId, caseId });
};

function activeWarning(now = Math.round(Date.now() / 1000)) {
  return { punishment: "Warn", $or: [{ expiretime: 0 }, { expiretime: null }, { expiretime: { $gt: now } }] };
}

Case.countWarnings = function(guildId, memberId) {
  return this.countDocuments({ guildId, member: memberId, ...activeWarning() });
};
Case.activeWarning = activeWarning;

module.exports = Case;
