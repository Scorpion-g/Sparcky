const logger = require("../../utils/logger");
const { t } = require("../../utils/t");
const GuildConfiguration = require("../../models/GuildConfiguration");
const { registerTempChannel, deleteIfEmptyTempChannel } = require("../../utils/tempVoice");

const MAX_CHANNEL_NAME_LENGTH = 100;

module.exports = {
  name: "voiceStateUpdate",
  async execute(client, oldState, newState) {
    const guildId = newState.guild?.id;
    if (!guildId) return;

    if (oldState.channelId && oldState.channelId !== newState.channelId) {
      await deleteIfEmptyTempChannel(oldState.channel).catch((err) => {
        logger.error(`Erreur suppression salon vocal temporaire : ${err?.message}`);
      });
    }

    const guildConfig = await GuildConfiguration.findOne({ guildId });
    if (!guildConfig || !guildConfig.vocChannelId) return;

    if (
      oldState.channelId !== newState.channelId &&
      newState.channelId === guildConfig.vocChannelId
    ) {
      const member = newState.member;
      if (!member) return;

      logger.info(`🎧 ${member.user.tag} a rejoint le salon de base !`);

      try {
        const baseChannel = newState.guild.channels.cache.get(
          guildConfig.vocChannelId,
        );
        if (!baseChannel) return;

        const defaultName = await t(
          { guildId },
          "VOICE.CREATE.DEFAULT_NAME",
          { username: member.user.username },
        );

        const prompt = await t(
          { guildId },
          "VOICE.CREATE.ASK_NAME",
          { member: `${member}` },
        );

        const askedMessage = await baseChannel.send(prompt);

        const nom = await new Promise((resolve) => {
          const filter = (m) => m.author.id === member.id;
          baseChannel
            .awaitMessages({
              filter,
              max: 1,
              time: 30000,
              errors: ["time"],
            })
            .then((collected) => {
              const response = collected.first()?.content?.trim();
              resolve(response || defaultName);
            })
            .catch(() => {
              resolve(defaultName);
            })
            .finally(() => {
              askedMessage.delete().catch(() => {});
            });
        });

        const newChannel = await newState.guild.channels.create({
          name: nom.slice(0, MAX_CHANNEL_NAME_LENGTH),
          type: 2,
          parent: newState.channel?.parent || null,
          permissionOverwrites: [
            {
              id: member.id,
              allow: [
                "Connect",
                "Speak",
                "MuteMembers",
                "DeafenMembers",
                "MoveMembers",
                "ManageChannels",
              ],
            },
            {
              id: newState.guild.roles.everyone,
              allow: ["Connect", "Speak"],
            },
          ],
        });

        try {
          await registerTempChannel(newChannel);
        } catch (err) {
          await newChannel.delete().catch(() => {}); // non mémorisé, il ne serait jamais supprimé
          throw err;
        }

        if (member.voice.channelId) {
          await member.voice.setChannel(newChannel);
        } else {
          await deleteIfEmptyTempChannel(newChannel); // parti pendant la question
        }
      } catch (error) {
        logger.error("Erreur lors de la création du salon vocal :", error);
      }
    }
  },
};
