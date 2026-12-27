const { COLORS } = require("../../utils/theme");
const { sendServerLog } = require("../../utils/serverLog");

const listMissing = (source, reference) =>
  source.filter((role) => !reference.has(role.id)).map((role) => `${role}`).join(" ");

module.exports = {
  name: "guildMemberUpdate",
  async execute(client, oldMember, newMember) {
    const added = listMissing(newMember.roles.cache, oldMember.roles.cache);
    const removed = listMissing(oldMember.roles.cache, newMember.roles.cache);
    if (!added && !removed) return;

    await sendServerLog(newMember.guild, "roles", async (t) => ({
      color: COLORS.INFO,
      title: await t("ROLES_CHANGED.TITLE"),
      description: await t("ROLES_CHANGED.DESCRIPTION", { user: `${newMember}` }),
      user: newMember.user,
      fields: [
        { name: await t("FIELDS.ADDED"), value: added },
        { name: await t("FIELDS.REMOVED"), value: removed },
      ],
    }));
  },
};
