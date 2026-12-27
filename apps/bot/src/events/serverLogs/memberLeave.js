const { time, TimestampStyles } = require("discord.js");
const { COLORS } = require("../../utils/theme");
const { sendServerLog } = require("../../utils/serverLog");

module.exports = {
  name: "guildMemberRemove",
  async execute(client, member) {
    const roles = member.roles.cache.filter((role) => role.id !== member.guild.id);
    await sendServerLog(member.guild, "members", async (t) => ({
      color: COLORS.NEUTRAL,
      title: await t("MEMBER_LEFT.TITLE"),
      description: await t("MEMBER_LEFT.DESCRIPTION", { user: `${member}`, count: member.guild.memberCount }),
      user: member.user,
      fields: [
        { name: await t("FIELDS.JOINED"), value: member.joinedAt ? time(member.joinedAt, TimestampStyles.RelativeTime) : "" },
        { name: await t("FIELDS.ROLES"), value: roles.map((role) => `${role}`).join(" ") },
      ],
    }));
  },
};
