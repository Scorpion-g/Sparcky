// utils/warnUtil.js
const { pushWarnHistory } = require("@sparcky/database");
const Warn = require("../models/Warn");
const { checkAndSanction } = require("./autoSanction");

/**
 * Ajoute un warn à un membre et applique la sanction si nécessaire
 * @param {import("discord.js").GuildMember} member
 * @param {string} reason
 * @param {import("discord.js").User} [moderator] auteur du warn, le bot par défaut (auto-modération)
 * @returns {number} le nombre total de warns
 */
async function addWarn(member, reason, moderator = member?.client?.user) {
  if (!member || !member.guild) return 0;

  const query = { userId: member.id, guildId: member.guild.id };
  const safeReason = typeof reason === "string" && reason.trim() ? reason : "";

  const warnDoc = await Warn.findOneAndUpdate(
    query,
    {
      $inc: { warn: 1 },
      $push: pushWarnHistory({
        type: "warn",
        reason: safeReason,
        moderatorId: moderator?.id,
        moderatorName: moderator?.tag,
      }),
    },
    { upsert: true, new: true },
  );

  // Auto-sanction centralisée
  await checkAndSanction(member, warnDoc.warn);

  return warnDoc.warn;
}

module.exports = { addWarn };
