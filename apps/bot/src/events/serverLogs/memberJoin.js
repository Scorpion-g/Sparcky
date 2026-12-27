const { time, TimestampStyles } = require("discord.js");
const { COLORS } = require("../../utils/theme");
const { sendServerLog } = require("../../utils/serverLog");

module.exports = {
  name: "guildMemberAdd",
  async execute(client, member) {
    await sendServerLog(member.guild, "members", async (t) => ({
      color: COLORS.SUCCESS,
      title: await t("MEMBER_JOINED.TITLE"),
      description: await t("MEMBER_JOINED.DESCRIPTION", { user: `${member}`, count: member.guild.memberCount }),
      user: member.user,
      fields: [
        { name: await t("FIELDS.ACCOUNT_CREATED"), value: time(member.user.createdAt, TimestampStyles.RelativeTime) },
      ],
    }));
  },
};
