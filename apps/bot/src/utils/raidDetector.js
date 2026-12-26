/**
 * Détecte les vagues d'arrivées, serveur par serveur.
 */
function createRaidDetector({ joinThreshold, joinWindowMs, lockdownMs }) {
  const joinsByGuild = new Map();
  const lockdownUntil = new Map();

  /**
   * Enregistre une arrivée.
   * @returns {{ locked: boolean, started: boolean }} locked : l'arrivée doit être bloquée ;
   * started : cette arrivée vient de déclencher le confinement.
   */
  function registerJoin(guildId, now = Date.now()) {
    const joins = (joinsByGuild.get(guildId) || []).filter((ts) => now - ts < joinWindowMs);
    joins.push(now);
    joinsByGuild.set(guildId, joins);

    const wasLocked = (lockdownUntil.get(guildId) || 0) > now;
    const isWave = joins.length >= joinThreshold;
    if (isWave) lockdownUntil.set(guildId, now + lockdownMs);

    return { locked: wasLocked || isWave, started: isWave && !wasLocked };
  }

  return { registerJoin };
}

module.exports = { createRaidDetector };
