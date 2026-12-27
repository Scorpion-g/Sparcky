const { COLORS } = require("../../utils/theme");
const { sendServerLog } = require("../../utils/serverLog");

module.exports = {
  name: "messageDeleteBulk",
  async execute(client, messages, channel) {
    await sendServerLog(channel.guild, "messages", async (t) => ({
      color: COLORS.DANGER,
      title: await t("BULK_DELETED.TITLE"),
      description: await t("BULK_DELETED.DESCRIPTION", { count: messages.size, channel: `${channel}` }),
    }), channel.id);
  },
};
