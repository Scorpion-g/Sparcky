const { EmbedBuilder, PermissionFlagsBits } = require("discord.js");
const discordTranscripts = require("discord-html-transcripts");
const FormSubmission = require("../models/FormSubmission");
const GuildConfiguration = require("../models/GuildConfiguration");
const TicketSettings = require("../models/Ticket");
const logger = require("./logger");

const TICKET_CHANNEL_PREFIXES = ["ticket-", "candidature-"];

// Salons en cours de fermeture, pour ignorer les doubles clics
const closingChannels = new Set();

async function archiveAndDelete(interaction, logChannel) {
  const { channel } = interaction;
  const transcript = await discordTranscripts.createTranscript(channel, {
    limit: -1,
    returnBuffer: false,
    fileName: await interaction.t("TICKET.TRANSCRIPT_FILENAME", { channel: channel.name }),
  });

  const logEmbed = new EmbedBuilder()
    .setTitle(await interaction.t("TICKET.CLOSE.LOG.TITLE"))
    .setDescription(
      await interaction.t("TICKET.CLOSE.LOG.DESCRIPTION", {
        channel: channel.name,
        user: interaction.user.tag,
      }),
    )
    .setColor("#ff0000")
    .setTimestamp();

  await logChannel.send({ embeds: [logEmbed], files: [transcript] });
  await channel.delete();
}

/**
 * Ferme le ticket ou la candidature du salon courant. Le salon n'est supprimé
 * qu'une fois sa transcription envoyée.
 */
async function closeTicket(interaction) {
  const { guild, channel, member } = interaction;
  await interaction.deferReply({ ephemeral: true });

  if (!TICKET_CHANNEL_PREFIXES.some((prefix) => channel.name.startsWith(prefix))) {
    return interaction.editReply({ content: await interaction.t("TICKET.NOT_A_TICKET") });
  }

  const [settings, config, submission] = await Promise.all([
    TicketSettings.findOne({ guildId: guild.id }).lean(),
    GuildConfiguration.findOne({ guildId: guild.id }).lean(),
    FormSubmission.findOne({ guildId: guild.id, ticketChannelId: channel.id }).lean(),
  ]);

  const supportRoleIds = [settings?.supportRoleId, config?.ticketSupportRoleId].filter(Boolean);
  const isSupport = supportRoleIds.some((id) => member.roles.cache.has(id));
  if (!isSupport && !member.permissions.has(PermissionFlagsBits.Administrator)) {
    return interaction.editReply({ content: await interaction.t("TICKET.CLOSE_NO_PERMISSION") });
  }

  // Une candidature sans salon de logs est archivée dans son salon staff
  const logChannel = [settings?.logChannelId, config?.ticketLogChannelId, submission?.channelId]
    .map((id) => guild.channels.cache.get(id))
    .find((candidate) => candidate?.isTextBased());
  if (!logChannel) {
    return interaction.editReply({ content: await interaction.t("TICKET.CLOSE.NO_LOG_CHANNEL") });
  }

  if (closingChannels.has(channel.id)) {
    return interaction.editReply({ content: await interaction.t("TICKET.CLOSE.IN_PROGRESS") });
  }
  closingChannels.add(channel.id);
  try {
    await archiveAndDelete(interaction, logChannel);
  } catch (err) {
    logger.error(`[TICKET] Fermeture de ${channel.id} impossible: ${err?.message}`);
    return interaction.editReply({ content: await interaction.t("TICKET.CLOSE.FAILED") });
  } finally {
    closingChannels.delete(channel.id);
  }
}

module.exports = { closeTicket };
