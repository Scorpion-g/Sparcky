const { COLORS } = require("../../utils/theme");
const { sendServerLog } = require("../../utils/serverLog");

module.exports = {
  name: "messageDelete",
  async execute(client, message) {
    if (!message.guild || message.author?.bot) return;

    await sendServerLog(message.guild, "messages", async (t) => {
      const channel = `<#${message.channelId}>`;
      const title = await t("MESSAGE_DELETED.TITLE");
      // Trop ancien ou envoyé avant le démarrage du bot : Discord ne transmet que son salon
      if (message.partial) {
        return { color: COLORS.DANGER, title, description: await t("MESSAGE_DELETED.UNKNOWN", { channel }) };
      }
      return {
        color: COLORS.DANGER,
        title,
        description: await t("MESSAGE_DELETED.DESCRIPTION", { user: `${message.author}`, channel }),
        user: message.author,
        fields: [
          { name: await t("FIELDS.CONTENT"), value: message.content },
          { name: await t("FIELDS.ATTACHMENTS"), value: message.attachments.map((file) => file.name).join("\n") },
        ],
      };
    }, message.channelId);
  },
};
