const { EmbedBuilder } = require("discord.js");
const GuildConfiguration = require("../../models/GuildConfiguration");
const logger = require("../../utils/logger");
const { t } = require("../../utils/t");
const { createRaidDetector } = require("../../utils/raidDetector");
const { JOIN_THRESHOLD, JOIN_WINDOW_MS, LOCKDOWN_MS } = require("../../data/antiRaidConfig");

const detector = createRaidDetector({
  joinThreshold: JOIN_THRESHOLD,
  joinWindowMs: JOIN_WINDOW_MS,
  lockdownMs: LOCKDOWN_MS,
});

module.exports = {
  name: "guildMemberAdd",
  async execute(client, member) {
    if (member.user.bot) return; // ajouté par un administrateur

    try {
      const guildId = member.guild.id;

      const guildConfig = await GuildConfiguration.findOne({ guildId });
      if (!guildConfig || !guildConfig.antiRaid) return;

      const { locked, started } = detector.registerJoin(guildId);
      if (!locked) return;

      const embed = new EmbedBuilder()
        .setColor("Red")
        .setTitle(await t({ guildId }, "AUTOMOD.ANTIRAID.LOG.TITLE"))
        .setDescription(
          await t({ guildId }, "AUTOMOD.ANTIRAID.LOG.DESCRIPTION", {
            tag: member.user.tag,
          }),
        )
        .setTimestamp();

      if (started) {
        embed.addFields({
          name: await t({ guildId }, "AUTOMOD.ANTIRAID.LOG.WAVE_TITLE"),
          value: await t({ guildId }, "AUTOMOD.ANTIRAID.LOG.WAVE", {
            count: JOIN_THRESHOLD,
            seconds: JOIN_WINDOW_MS / 1000,
            minutes: LOCKDOWN_MS / 60_000,
          }),
        });
      }

      const logChannelId = guildConfig.modLogChannel;
      if (logChannelId) {
        const logChannel = member.guild.channels.cache.get(logChannelId);
        if (logChannel && logChannel.isTextBased()) {
          logChannel.send({ embeds: [embed] }).catch(() => {});
        }
      }

      try {
        await member.send(await t({ guildId }, "AUTOMOD.ANTIRAID.DM"));
      } catch (err) {
        logger.error("Impossible d'envoyer un MP au membre:", err);
      }

      const kickReason = await t({ guildId }, "AUTOMOD.ANTIRAID.KICK_REASON");
      await member.kick(kickReason);
    } catch (error) {
      logger.error("Erreur event guildMemberAdd:", error);
    }
  },
};
