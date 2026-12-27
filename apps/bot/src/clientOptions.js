const { IntentsBitField, Options, Partials } = require("discord.js");

module.exports = {
  intents: [
    IntentsBitField.Flags.Guilds,
    IntentsBitField.Flags.GuildMembers,
    IntentsBitField.Flags.GuildMessages,
    IntentsBitField.Flags.GuildPresences,
    IntentsBitField.Flags.MessageContent,
    IntentsBitField.Flags.GuildVoiceStates,
    IntentsBitField.Flags.GuildMessageReactions,
    IntentsBitField.Flags.GuildModeration,
    IntentsBitField.Flags.GuildIntegrations,
    IntentsBitField.Flags.GuildWebhooks,
    IntentsBitField.Flags.DirectMessages,
    IntentsBitField.Flags.DirectMessageReactions,
    IntentsBitField.Flags.DirectMessageTyping,
  ],
  // Signale aussi la suppression des messages absents du cache (sans leur contenu)
  partials: [Partials.Message],
  makeCache: Options.cacheWithLimits({
    MessageManager: 100, // par salon, pour les logs de messages supprimés ou modifiés
    UserManager: 50,
  }),
};
