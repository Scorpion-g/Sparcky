const logger = require("./logger");

/**
 * Met tous les membres en cache : discord.js n'émet ni départ ni changement de rôle
 * pour un membre absent du cache.
 */
async function cacheGuildMembers(guild) {
  try {
    await guild.members.fetch();
  } catch (err) {
    logger.warn(`Impossible de charger les membres du serveur ${guild.id}: ${err?.message}`);
  }
}

module.exports = { cacheGuildMembers };
