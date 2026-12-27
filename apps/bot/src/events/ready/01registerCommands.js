const getLocalCommands = require("../../utils/getLocalCommands");
const logger = require("../../utils/logger");

/** Serveurs de développement, où les commandes propres au serveur sont actives immédiatement. */
function getTargetGuildIds() {
  return (process.env.GUILD_IDS || process.env.GUILD_ID || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

function isGlobalSyncEnabled() {
  if (process.env.SYNC_GLOBAL === "true") return true;
  return process.env.NODE_ENV !== "development" && process.env.DEV_MODE !== "true";
}

/** Applique `sync` à chaque serveur ciblé ; un serveur inaccessible ne bloque pas les autres. */
async function forEachTargetGuild(client, sync) {
  for (const guildId of getTargetGuildIds()) {
    try {
      await sync(await client.guilds.fetch(guildId));
    } catch (err) {
      logger.warn(`Impossible de synchroniser les commandes du serveur (${guildId}): ${err?.message}`);
    }
  }
}

module.exports = {
  name: "registerCommands",
  async execute(client) {
    try {
      const localCommands = getLocalCommands();
      for (const command of localCommands) client.commands.set(command.data.name, command);
      const payload = localCommands.map((command) => command.data.toJSON());

      // `set` remplace toute la liste en une requête : rien à comparer, rien d'oublié
      if (!isGlobalSyncEnabled()) {
        await forEachTargetGuild(client, (guild) => guild.commands.set(payload));
        logger.info("ℹ️ Mode dev : commandes synchronisées sur les serveurs cibles uniquement.");
        return;
      }

      await client.application.commands.set(payload);
      // Une commande à la fois globale et propre au serveur s'affiche en double
      await forEachTargetGuild(client, async (guild) => {
        const { size } = await guild.commands.fetch();
        if (size === 0) return;
        await guild.commands.set([]);
        logger.info(`🗑️ ${size} commandes en double retirées de ${guild.name}`);
      });
      logger.info(`✅ ${payload.length} commandes synchronisées.`);
    } catch (error) {
      logger.error("❌ Erreur lors de la synchronisation des commandes:", error);
    }
  },
};
