const { Listener } = require("@sapphire/framework");
const { ActivityType } = require("discord.js");

class ReadyListener extends Listener {
  constructor(context, options) {
    super(context, {
      ...options,
      once: true,
      event: "clientReady",
    });
  }
  /**
   *
   * @param {import("discord.js").Client} client
   */
  run(client) {
    if (require("../../config.json").process.botmode == "custom") {
      // const bots = JSON.parse(
      //   fs.readFileSync(require("../../custombot").list, "utf8"),
      // );

      // const foundToken = bots.find((b) => b.token == client.token);
      // if (!foundToken) {
      // }
      console.log(`[warning] Bot is running in custom mode, which is deprecated and will be removed in future versions.`);
    }
    else {
      const { username, id } = client.user;
      this.container.logger.info(
        `Bot client successfully started as ${username} (${id})`,
      );
      require("../../tools/timedMessages").startTimedMessages();
      // The website's command list, for when it runs without the bot (dashboard-only mode).
      // Each cluster watches the shared SQLite job table; a conditional delete\n      // ensures only one cluster executes a given job.\n      require("../../tools/scheduler").start(client);\n      if (!client.cluster || client.cluster.id === 0) {\n        require("../../tools/commandCatalog").saveCatalog();
        // Recover reminders that came due while the bot was offline.
        require("../../tools/reminders").recoverReminders().catch((err) => console.error("[reminders] Recovery failed", err));
        // YouTube, Twitch, Bluesky... notifications.
        require("../../tools/notifications").start();
      }
      client.user.setActivity({
        name: `/help || phoenix.sylveondev.xyz 🦊`,
        type: ActivityType.Custom,
      });
    }
  }
}
module.exports = {
  ReadyListener,
};