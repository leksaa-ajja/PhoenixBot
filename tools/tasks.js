const scheduler = require("./scheduler");
const jobId = (taskName, guildId, userId) => `${taskName}-${guildId}-${userId}`;
async function scheduleMemberTask(taskName, payload, delay) {
  const id = jobId(taskName, payload.guildid, payload.memberid);
  await scheduler.cancel(id);
  return scheduler.schedule(taskName, payload, delay, id);
}
async function cancelMemberTask(taskName, guildId, userId) {
  return scheduler.cancel(jobId(taskName, guildId, userId));
}
module.exports = { scheduleMemberTask, cancelMemberTask, jobId };
