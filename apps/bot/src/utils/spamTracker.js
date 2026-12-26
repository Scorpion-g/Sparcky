/**
 * Suit les rafales de messages, par serveur et par membre.
 */
function createSpamTracker({ maxMessages, windowMs }) {
  const members = new Map();

  function pruneExpired(now) {
    for (const [key, { timestamps }] of members) {
      if (now - timestamps.at(-1) >= windowMs) members.delete(key);
    }
  }

  /**
   * Enregistre un message.
   * @returns {{ isSpam: boolean, shouldSanction: boolean }} shouldSanction n'est vrai
   * qu'une fois par rafale (jusqu'à windowMs de silence) : la suite est seulement à supprimer.
   */
  function registerMessage(guildId, userId, now = Date.now()) {
    pruneExpired(now);
    const key = `${guildId}:${userId}`;
    const previous = members.get(key) || { timestamps: [], sanctioned: false };
    const timestamps = previous.timestamps.filter((ts) => now - ts < windowMs);
    timestamps.push(now);

    const isSpam = timestamps.length > maxMessages;
    members.set(key, { timestamps, sanctioned: previous.sanctioned || isSpam });
    return { isSpam, shouldSanction: isSpam && !previous.sanctioned };
  }

  return { registerMessage };
}

module.exports = { createSpamTracker };
