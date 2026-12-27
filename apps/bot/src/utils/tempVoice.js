const TempVoiceChannel = require("../models/TempVoiceChannel");
const logger = require("./logger");

function registerTempChannel(channel) {
  return TempVoiceChannel.create({ channelId: channel.id, guildId: channel.guild.id });
}

/** Supprime le salon s'il est vide et s'il a été créé par le bot. */
async function deleteIfEmptyTempChannel(channel) {
  if (!channel || channel.members.size > 0) return;
  const isTemporary = await TempVoiceChannel.exists({ channelId: channel.id });
  if (!isTemporary || channel.members.size > 0) return;

  try {
    await channel.delete();
    await TempVoiceChannel.deleteOne({ channelId: channel.id });
    logger.info(`🗑️ Salon ${channel.name} supprimé (vide).`);
  } catch (err) {
    logger.warn(`Impossible de supprimer le salon vocal temporaire ${channel.id}: ${err?.message}`);
  }
}

/** Au démarrage : supprime les salons vidés pendant que le bot était arrêté. */
async function cleanupTempChannels(client) {
  for (const { channelId, guildId } of await TempVoiceChannel.find().lean()) {
    const guild = client.guilds.cache.get(guildId);
    if (guild && !guild.available) continue; // panne Discord : ne rien conclure
    const channel = guild?.channels.cache.get(channelId);
    if (channel) await deleteIfEmptyTempChannel(channel);
    else await TempVoiceChannel.deleteOne({ channelId });
  }
}

module.exports = { registerTempChannel, deleteIfEmptyTempChannel, cleanupTempChannels };
