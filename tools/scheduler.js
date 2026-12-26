"use strict";

const { getDatabase } = require("./sqlite");

const timers = new Map();
const dueTimes = new Map();
let client;
let started = false;

const handlers = {
  reminder: async (payload) => {
    const Reminder = require("./models/Reminder");
    const reminder = await Reminder.findById(payload?.id).lean();
    if (reminder) await require("./reminders").deliver(reminder);
  },
  tempBan: (payload) => require("../scheduled-tasks/tempBan").run(client, payload),
  tempMute: (payload) => require("../scheduled-tasks/tempMute").run(client, payload),
  autoKick: (payload) => require("../scheduled-tasks/autoKick").run(client, payload),
  countingRole: (payload) => require("../scheduled-tasks/countingRole").run(client, payload),
};

function arm(job) {
  clearTimeout(timers.get(job.id));
  const delay = Math.max(0, Number(job.due_at) - Date.now());
  const timer = setTimeout(async () => {
    if (delay > 2_147_000_000) return arm({ ...job, due_at: Date.now() + 86_400_000 });
    timers.delete(job.id);
    dueTimes.delete(job.id);
    const db = getDatabase();
    const claimed = db.prepare("DELETE FROM scheduled_jobs WHERE id = ? AND due_at = ?").run(job.id, job.due_at);
    if (!claimed.changes) return;
    try {
      const handler = handlers[job.name];
      if (!handler) throw new Error(`Unknown scheduled task: ${job.name}`);
      await handler(JSON.parse(job.payload));
    } catch (error) {
      console.error(`[scheduler] ${job.name} failed:`, error);
      // Retry transient Discord/API failures without losing the persisted job.
      schedule(job.name, JSON.parse(job.payload), 60_000, job.id).catch((err) => console.error("[scheduler] Retry failed:", err));
    }
  }, Math.min(delay, 2_147_000_000));
  timer.unref?.();
  timers.set(job.id, timer);
  dueTimes.set(job.id, Number(job.due_at));
}

async function schedule(name, payload, delay, id = `${name}-${require("node:crypto").randomUUID()}`) {
  const dueAt = Date.now() + Math.max(0, Number(delay) || 0);
  const serialized = JSON.stringify(payload ?? {});
  getDatabase().prepare(
    "INSERT INTO scheduled_jobs(id,name,payload,due_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,payload=excluded.payload,due_at=excluded.due_at",
  ).run(id, name, serialized, dueAt);
  if (started) arm({ id, name, payload: serialized, due_at: dueAt });
  return id;
}

async function cancel(id) {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  dueTimes.delete(id);
  return getDatabase().prepare("DELETE FROM scheduled_jobs WHERE id = ?").run(id).changes > 0;
}

async function cancelGuild(guildId) {
  const rows = getDatabase().prepare("SELECT id,payload FROM scheduled_jobs").all();
  let removed = 0;
  for (const row of rows) {
    let payload;
    try { payload = JSON.parse(row.payload); } catch { continue; }
    if (String(payload.guildid ?? payload.guildId ?? "") !== String(guildId)) continue;
    const timer = timers.get(row.id);
    if (timer) clearTimeout(timer);
    timers.delete(row.id);
    dueTimes.delete(row.id);
    removed += getDatabase().prepare("DELETE FROM scheduled_jobs WHERE id = ?").run(row.id).changes;
  }
  return removed;
}

function start(discordClient) {
  if (started) return;
  client = discordClient;
  started = true;
  const jobs = getDatabase().prepare("SELECT id,name,payload,due_at FROM scheduled_jobs ORDER BY due_at").all();
  for (const job of jobs) arm(job);
  console.log(`[scheduler] Restored ${jobs.length} persisted job(s) from SQLite.`);
  // Every cluster polls the shared SQLite file so jobs created by another cluster
  // are picked up. The conditional DELETE above ensures only one cluster runs each job.
  const poll = setInterval(() => {
    const pending = getDatabase().prepare("SELECT id,name,payload,due_at FROM scheduled_jobs").all();
    for (const job of pending) if (dueTimes.get(job.id) !== Number(job.due_at)) arm(job);
  }, 5000);
  poll.unref?.();
}

module.exports = { schedule, cancel, cancelGuild, start };
