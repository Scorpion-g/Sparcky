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

module.exports = { drawWinners, reclaimCoinsUpdate };
