/**
 * Tire des gagnants au hasard, sans doublon, parmi les participants non exclus.
 */
function drawWinners(participants, winnersCount, excluded = []) {
  const excludedIds = new Set(excluded);
  const pool = [...new Set(participants || [])].filter((id) => !excludedIds.has(id));
  const winners = [];
  while (winners.length < (winnersCount || 1) && pool.length > 0) {
    const index = Math.floor(Math.random() * pool.length);
    winners.push(pool.splice(index, 1)[0]);
  }
  return winners;
}

/** Mise à jour MongoDB qui retire des pièces sans jamais passer sous 0. */
function reclaimCoinsUpdate(amount) {
  return [{ $set: { balance: { $max: [0, { $subtract: ["$balance", amount] }] } } }];
}

const DISTRIBUTION_LOCK_MS = 60_000;

// Pendant la distribution, un reroll reprendrait des pièces pas encore versées.
// Le verrou expire seul si le processus s'arrête en cours de route.
const lockDistribution = () => ({ distributionLockedUntil: new Date(Date.now() + DISTRIBUTION_LOCK_MS) });
const whenNotDistributing = () => ({
  $or: [{ distributionLockedUntil: null }, { distributionLockedUntil: { $lte: new Date() } }],
});
const UNLOCK_DISTRIBUTION = { $unset: { distributionLockedUntil: "" } };

module.exports = { drawWinners, reclaimCoinsUpdate, lockDistribution, whenNotDistributing, UNLOCK_DISTRIBUTION };
