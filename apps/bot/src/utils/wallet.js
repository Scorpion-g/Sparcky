const { createHash } = require("crypto");
const User = require("../models/User");

// Toute variation de solde passe par un $inc atomique. Ne jamais faire
// « findOne → balance += x → save » : deux actions simultanées s'écraseraient.

/** Crée le profil s'il n'existe pas. L'_id déterministe empêche deux créations simultanées. */
async function ensureUser(userId, guildId) {
  const _id = createHash("sha256").update(`${guildId}:${userId}`).digest("hex").slice(0, 24);
  try {
    await User.updateOne({ userId, guildId }, { $setOnInsert: { _id } }, { upsert: true });
  } catch (err) {
    if (err?.code !== 11000) throw err; // créé entre-temps par une autre action
  }
}

/** Crédite un membre et retourne son profil à jour. */
async function credit(userId, guildId, amount) {
  await ensureUser(userId, guildId);
  return User.findOneAndUpdate({ userId, guildId }, { $inc: { balance: amount } }, { new: true });
}

/** Débite un membre. Retourne son profil à jour, ou null si le solde est insuffisant. */
async function debit(userId, guildId, amount) {
  return User.findOneAndUpdate(
    { userId, guildId, balance: { $gte: amount } },
    { $inc: { balance: -amount } },
    { new: true },
  );
}

/** Condition « jamais utilisé, ou utilisé au plus tard à `cutoff` ». */
function readySince(field, cutoff) {
  return { $or: [{ [field]: null }, { [field]: { $lte: cutoff } }] };
}

/**
 * Verse une récompense à délai (daily, work, vote).
 * Retourne le profil à jour, ou null si elle a déjà été réclamée après `cutoff`.
 */
async function claimTimedReward(userId, guildId, field, cutoff, amount) {
  await ensureUser(userId, guildId);
  return User.findOneAndUpdate(
    { userId, guildId, ...readySince(field, cutoff) },
    { $inc: { balance: amount }, $set: { [field]: new Date() } },
    { new: true },
  );
}

module.exports = { ensureUser, credit, debit, readySince, claimTimedReward };
