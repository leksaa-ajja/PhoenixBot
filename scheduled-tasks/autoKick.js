const { getSettings } = require("../tools/guildSettings");
const { emoji } = require("../tools/errorReporter");
const mod = require("../tools/moderation");
async function run(client, payload) {
  const guild = await client.guilds.fetch(payload?.guildid).catch(() => undefined);
  if (!guild) return console.log("Error processing autokick: No guild found");
  const member = await guild.members.fetch(payload?.memberid).catch(() => undefined);
  if (!member) return;
  const settings = await getSettings(guild.id);
  const neededRole = settings.automod?.autokick?.neededRole;
  if (neededRole && member.roles.cache.has(neededRole)) return;
  if (!neededRole && member.roles.cache.size > 1) return;
  const reason = "Automod action for not getting a role on time";
  await member.send(`${emoji("warning")} You have been automatically kicked from **${guild.name}** for not getting your role on time.`).catch(() => undefined);
  try { await member.kick(reason); } catch (err) { return console.log(`Automatic autokick failed: ${err}`); }
  console.log("Successfully processed autokick");
  await mod.sendAutomodLog(guild, settings, { title: "Kick (Automatic)", memberId: member.id, reason });
}
module.exports = { run };
