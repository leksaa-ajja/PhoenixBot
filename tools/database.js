const { getDatabase, close } = require("./sqlite");
const settings = require("./SettingsSchema");

/** Open the local SQLite database before the bot or dashboard starts. */
const connect = async () => {
  try {
    getDatabase();
    console.log("Success in connecting to SQLite.");
  } catch (err) {
    console.error("Error in connecting to SQLite.", err);
    throw err;
  }
};

const disconnect = async () => {
  try {
    close();
    console.log("Success in disconnecting from SQLite.");
  } catch (err) {
    console.error("Failed to disconnect from SQLite.", err);
    throw err;
  }
};

/** Ensure a settings document exists for a guild. */
const initGuildDatabase = async (guildId) => {
  try {
    await settings.updateOne(
      { _id: String(guildId) },
      { $setOnInsert: { _id: String(guildId) } },
      { upsert: true },
    );
    return ["ok"];
  } catch (err) {
    console.error("Failed to initialize the database.", err);
    return ["error", err];
  }
};

const cleanupGuildDatabase = async (guildId) => {
  try {
    await settings.findByIdAndDelete(String(guildId));
    await require("./models/Case").deleteMany({ guildId: String(guildId) });
    await require("./models/LevelMember").deleteMany({ guildId: String(guildId) });
    console.log(`Deleted SQLite data for ${guildId}`);
    return ["ok"];
  } catch (err) {
    console.error("Failed to delete the database.", err);
    return ["error", err];
  }
};

exports.connect = connect;
exports.disconnect = disconnect;
exports.initGuildDatabase = initGuildDatabase;
exports.cleanupGuildDatabase = cleanupGuildDatabase;
