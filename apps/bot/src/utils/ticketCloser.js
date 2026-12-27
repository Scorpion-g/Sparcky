const { AttachmentBuilder, EmbedBuilder, OverwriteType, PermissionFlagsBits } = require("discord.js");
const discordTranscripts = require("discord-html-transcripts");
const FormSubmission = require("../models/FormSubmission");
const GuildConfiguration = require("../models/GuildConfiguration");
const TicketSettings = require("../models/Ticket");
const logger = require("./logger");
const { t } = require("./t");
const { saveTranscript } = require("./transcriptStore");

const TICKET_CHANNEL_PREFIXES = ["ticket-", "candidature-"];

// Salons en cours de fermeture, pour ignorer les doubles clics
const closingChannels = new Set();

const isTicketChannel = (channel) => TICKET_CHANNEL_PREFIXES.some((prefix) => channel.name.startsWith(prefix));

async function loadTicketContext(channel) {
  const guildId = channel.guild.id;
  const [settings, config, submission] = await Promise.all([
    TicketSettings.findOne({ guildId }).lean(),
    GuildConfiguration.findOne({ guildId }).lean(),
    FormSubmission.findOne({ guildId, ticketChannelId: channel.id }).lean(),
  ]);
  return {
    supportRoleIds: [settings?.supportRoleId, config?.ticketSupportRoleId].filter(Boolean),
    // Une candidature sans salon de logs est archivée dans son salon staff
    logChannel: [settings?.logChannelId, config?.ticketLogChannelId, submission?.channelId]
      .map((id) => channel.guild.channels.cache.get(id))
      .find((candidate) => candidate?.isTextBased()),
  };
}

/** Nom du membre pour qui le salon a été ouvert, d'après ses permissions. */
async function findOpener(channel) {
  const overwrite = channel.permissionOverwrites.cache.find(
    ({ id, type }) => type === OverwriteType.Member && id !== channel.client.user.id,
  );
  if (!overwrite) return null;
  const user = await channel.client.users.fetch(overwrite.id).catch(() => null);
  return user?.tag ?? overwrite.id;
}

async function sendToLogChannel(channel, logChannel, html, closedBy) {
  const target = { guildId: channel.guild.id };
  const logEmbed = new EmbedBuilder()
    .setTitle(await t(target, "TICKET.CLOSE.LOG.TITLE"))
    .setDescription(await t(target, "TICKET.CLOSE.LOG.DESCRIPTION", { channel: channel.name, user: closedBy }))
    .setColor("#ff0000")
    .setTimestamp();
  const name = await t(target, "TICKET.TRANSCRIPT_FILENAME", { channel: channel.name });
  await logChannel.send({ embeds: [logEmbed], files: [new AttachmentBuilder(Buffer.from(html), { name })] });
}

/**
 * Archive le ticket (panel et salon de logs), puis supprime le salon.
 * Il n'est supprimé que si au moins une copie a été conservée.
 * @returns {Promise<string|null>} clé i18n de l'erreur, ou null si le ticket est fermé
 */
async function archiveAndDelete(channel, logChannel, closedBy) {
  if (closingChannels.has(channel.id)) return "TICKET.CLOSE.IN_PROGRESS";
  closingChannels.add(channel.id);
  try {
    const html = await discordTranscripts.createTranscript(channel, { limit: -1, returnType: "string" });
    const copies = [saveTranscript({ channel, html, openedBy: await findOpener(channel), closedBy })];
    if (logChannel) copies.push(sendToLogChannel(channel, logChannel, html, closedBy));

    const results = await Promise.allSettled(copies);
    for (const { reason } of results.filter((r) => r.status === "rejected")) {
      logger.warn(`[TICKET] Copie de la transcription de ${channel.id} non conservée: ${reason?.message}`);
    }
    if (results.every((r) => r.status === "rejected")) return "TICKET.CLOSE.FAILED";

    await channel.delete();
    return null;
  } catch (err) {
    logger.error(`[TICKET] Fermeture de ${channel.id} impossible: ${err?.message}`);
    return "TICKET.CLOSE.FAILED";
  } finally {
    closingChannels.delete(channel.id);
  }
}

/** Ferme le ticket ou la candidature du salon courant (commande ou bouton). */
async function closeTicket(interaction) {
  const { channel, member } = interaction;
  await interaction.deferReply({ ephemeral: true });

  if (!isTicketChannel(channel)) {
    return interaction.editReply({ content: await interaction.t("TICKET.NOT_A_TICKET") });
  }

  const { supportRoleIds, logChannel } = await loadTicketContext(channel);
  const isSupport = supportRoleIds.some((id) => member.roles.cache.has(id));
  if (!isSupport && !member.permissions.has(PermissionFlagsBits.Administrator)) {
    return interaction.editReply({ content: await interaction.t("TICKET.CLOSE_NO_PERMISSION") });
  }

  const error = await archiveAndDelete(channel, logChannel, interaction.user.tag);
  if (error) return interaction.editReply({ content: await interaction.t(error) });
}

/**
 * Ferme un ticket à la demande du panel, qui a déjà vérifié les droits de l'utilisateur.
 * @returns {Promise<string|null>} clé i18n de l'erreur, ou null si le ticket est fermé
 */
async function closeTicketFromPanel(client, { guildId, channelId, closedBy }) {
  const channel = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
  if (!channel || !isTicketChannel(channel)) return "TICKET.NOT_A_TICKET";
  const { logChannel } = await loadTicketContext(channel);
  return archiveAndDelete(channel, logChannel, closedBy);
}

module.exports = { closeTicket, closeTicketFromPanel };
