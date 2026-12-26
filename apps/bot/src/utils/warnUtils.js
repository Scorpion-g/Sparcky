// utils/warnUtil.js
const Warn = require("../models/Warn");
const { checkAndSanction } = require("./autoSanction");

/**
 * Ajoute un warn à un membre et applique la sanction si nécessaire
 * @param {import("discord.js").GuildMember} member
 * @param {string} reason
 * @returns {number} le nombre total de warns
 */
async function addWarn(member, reason) {
  if (!member || !member.guild) return 0;

  const query = { userId: member.id, guildId: member.guild.id };
  const safeReason = typeof reason === "string" && reason.trim() ? reason : "";

  const warnDoc = await Warn.findOneAndUpdate(
    query,
    { $inc: { warn: 1 }, ...(safeReason ? { $push: { raison: safeReason } } : {}) },
    { upsert: true, new: true },
  );

  // Auto-sanction centralisée
  await checkAndSanction(member, warnDoc.warn);

  return warnDoc.warn;
}

module.exports = { addWarn };
