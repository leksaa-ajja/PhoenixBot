const Reminder = require("../tools/models/Reminder");
const { deliver } = require("../tools/reminders");
async function run(client, payload) {
  const reminder = await Reminder.findById(payload?.id).lean().catch(() => null);
  if (reminder) await deliver(reminder);
}
module.exports = { run };
