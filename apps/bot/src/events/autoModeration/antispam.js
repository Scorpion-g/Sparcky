const { EmbedBuilder, PermissionsBitField, PermissionFlagsBits } = require("discord.js");
const GuildConfiguration = require("../../models/GuildConfiguration");
const { addWarn } = require("../../utils/warnUtils");
const logger = require("../../utils/logger");
const { t } = require("../../utils/t");
const { createSpamTracker } = require("../../utils/spamTracker");
const { MAX_MESSAGES, WINDOW_MS, TIMEOUT_MS } = require("../../data/antiSpamConfig");

const tracker = createSpamTracker({ maxMessages: MAX_MESSAGES, windowMs: WINDOW_MS });

module.exports = {
  name: "messageCreate",
  async execute(client, message) {
    if (message.author.bot || !message.guild) return;

    // Ignorer les modérateurs et administrateurs
    if (
      message.member?.permissions.has(PermissionFlagsBits.Administrator) ||
      message.member?.permissions.has(PermissionFlagsBits.ManageMessages)
    ) {
      return;
    }

    const guildConfig = await GuildConfiguration.findOne({
      guildId: message.guild.id,
    });
    if (!guildConfig || !guildConfig.antispam) return;

    const { isSpam, shouldSanction } = tracker.registerMessage(message.guild.id, message.author.id);
    if (!isSpam) return;

    try {
      if (message.deletable) await message.delete().catch(() => {});
      if (!shouldSanction) return;

      const reason = await t({ guildId: message.guild.id }, "AUTOMOD.ANTISPAM.REASON");

      const member = await message.guild.members.fetch(message.author.id);

      // Avant addWarn : sinon ce timeout court remplacerait celui, plus long, de l'auto-sanction
      if (
        message.guild.members.me.permissions.has(PermissionsBitField.Flags.ModerateMembers)
      ) {
        if (member.moderatable) {
          await member.timeout(TIMEOUT_MS, reason).catch(() => {});
          const timeoutMessage = await message.channel.send({
            content: await t(
              { guildId: message.guild.id },
              "AUTOMOD.TIMEOUT.MESSAGE",
              { memberId: message.author.id, seconds: TIMEOUT_MS / 1000 },
            ),
            embeds: [
              new EmbedBuilder()
                .setColor("#FFA500")
                .setDescription(
                  await t(
                    { guildId: message.guild.id },
                    "AUTOMOD.TIMEOUT.DESCRIPTION",
                  ),
                )
                .setTimestamp(),
            ],
          }).catch(() => null); // sans droit d'écriture, le warn doit quand même être enregistré
          if (timeoutMessage?.deletable)
            setTimeout(() => timeoutMessage.delete().catch(() => {}), 5000);
        }
      }

      const warnCount = await addWarn(member, reason);

      await message.author
        .send({
          embeds: [
            new EmbedBuilder()
              .setColor("#FF0000")
              .setTitle(
                await t({ guildId: message.guild.id }, "AUTOMOD.DM.WARN_TITLE", {
                  guild: message.guild.name,
                }),
              )
              .addFields(
                { name: await t({ guildId: message.guild.id }, "COMMON.REASON"), value: reason },
                {
                  name: await t({ guildId: message.guild.id }, "AUTOMOD.DM.TOTAL_WARNS"),
                  value: `${warnCount}`,
                },
              )
              .setTimestamp(),
          ],
        })
        .catch(() => {});

      const logChannel = message.guild.channels.cache.get(guildConfig?.modLogChannel);
      if (logChannel && logChannel.isTextBased()) {
        const truncated =
          message.content.length > 1024
            ? message.content.slice(0, 1021) + "..."
            : message.content;

        const logEmbed = new EmbedBuilder()
          .setColor("#FF0000")
          .setTitle(
            await t({ guildId: message.guild.id }, "AUTOMOD.ANTISPAM.LOG.TITLE"),
          )
          .addFields(
            {
              name: await t({ guildId: message.guild.id }, "AUTOMOD.LOG.USER"),
              value: `${message.author.tag} (${message.author.id})`,
              inline: false,
            },
            {
              name: await t({ guildId: message.guild.id }, "AUTOMOD.LOG.MESSAGE"),
              value: truncated,
              inline: false,
            },
            {
              name: await t({ guildId: message.guild.id }, "AUTOMOD.LOG.CHANNEL"),
              value: `${message.channel}`,
              inline: true,
            },
            {
              name: await t({ guildId: message.guild.id }, "AUTOMOD.LOG.TOTAL_WARNS"),
              value: `${warnCount}`,
              inline: true,
            },
          )
          .setTimestamp();
        logChannel.send({ embeds: [logEmbed] }).catch(() => {});
      }
    } catch (error) {
      logger.error("Erreur lors de la gestion de l'antispam :", error);
    }
  },
};
