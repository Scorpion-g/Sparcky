const { COLORS } = require("../../utils/theme");
const { sendServerLog } = require("../../utils/serverLog");

module.exports = {
  name: "messageUpdate",
  async execute(client, oldMessage, newMessage) {
    // Discord émet aussi cet événement pour un aperçu de lien ou un épinglage
    if (!newMessage.guild || oldMessage.partial || newMessage.author?.bot) return;
    if (oldMessage.content === newMessage.content) return;

    await sendServerLog(newMessage.guild, "messages", async (t) => ({
      color: COLORS.WARNING,
      title: await t("MESSAGE_EDITED.TITLE"),
      description: await t("MESSAGE_EDITED.DESCRIPTION", {
        user: `${newMessage.author}`,
        channel: `<#${newMessage.channelId}>`,
        url: newMessage.url,
      }),
      user: newMessage.author,
      fields: [
        { name: await t("FIELDS.BEFORE"), value: oldMessage.content },
        { name: await t("FIELDS.AFTER"), value: newMessage.content },
      ],
    }), newMessage.channelId);
  },
};
