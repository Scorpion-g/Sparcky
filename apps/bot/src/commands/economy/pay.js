const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const { credit, debit } = require("../../utils/wallet");
const GuildConfiguration = require("../../models/GuildConfiguration");
const logger = require("../../utils/logger");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("pay")
    .setDescription("Payer un utilisateur")
    .setDescriptionLocalizations({
      "en-US": "Pay a user",
    })
    .addUserOption((option) =>
      option
        .setName("utilisateur")
        .setDescription("Utilisateur à qui vous voulez payer")
        .setDescriptionLocalizations({
          "en-US": "User you want to pay",
        })
        .setRequired(true),
    )
    .addIntegerOption((option) =>
      option
        .setName("montant")
        .setDescription("Montant à payer")
        .setDescriptionLocalizations({
          "en-US": "Amount to pay",
        })
        .setRequired(true),
    ),
  async execute(interaction) {
    if (!interaction.inGuild()) {
      return interaction.reply({
        content: "Cette commande doit être exécutée sur un serveur.",
        ephemeral: true,
      });
    }

    const guildConfig = await GuildConfiguration.findOne({ guildId: interaction.guild.id }).lean();
    if (guildConfig && guildConfig.economyEnabled === false) {
      return interaction.reply({
        content: "❌ Le système d'économie est actuellement désactivé sur ce serveur.",
        ephemeral: true,
      });
    }

    const targetUser = interaction.options.getUser("utilisateur");
    const amount = interaction.options.getInteger("montant");

    if (targetUser.id === interaction.user.id) {
      return interaction.reply({
        content: await interaction.t("ECONOMY.PAY.SELF"),
        ephemeral: true,
      });
    }

    if (targetUser.bot) {
      return interaction.reply({
        content: "❌ Vous ne pouvez pas transférer d'argent à un robot.",
        ephemeral: true,
      });
    }

    if (amount <= 0) {
      return interaction.reply({
        content: await interaction.t("ECONOMY.PAY.INVALID_AMOUNT"),
        ephemeral: true,
      });
    }

    await interaction.deferReply({ ephemeral: true });

    try {
      if (!(await debit(interaction.user.id, interaction.guild.id, amount))) {
        return interaction.editReply({
          content: await interaction.t("ECONOMY.PAY.INSUFFICIENT"),
          ephemeral: true,
        });
      }

      try {
        await credit(targetUser.id, interaction.guild.id, amount);
      } catch (err) {
        await credit(interaction.user.id, interaction.guild.id, amount);
        throw err;
      }

      const embed = new EmbedBuilder()
        .setTitle(await interaction.t("ECONOMY.PAY.EMBED.TITLE"))
        .setDescription(await interaction.t("ECONOMY.PAY.EMBED.DESCRIPTION"))
        .addFields(
          {
            name: await interaction.t("ECONOMY.PAY.EMBED.FIELDS.PAYER"),
            value: `<@${interaction.user.id}>`,
            inline: true,
          },
          {
            name: await interaction.t("ECONOMY.PAY.EMBED.FIELDS.PAYEE"),
            value: `<@${targetUser.id}>`,
            inline: true,
          },
          {
            name: await interaction.t("ECONOMY.PAY.EMBED.FIELDS.AMOUNT"),
            value: `${amount}`,
            inline: true,
          },
        )
        .setColor("#00FF00")
        .setTimestamp();

      await interaction.editReply({ embeds: [embed], ephemeral: true });
    } catch (error) {
      logger.error(`Erreur lors du paiement: ${error}`);
      await interaction.editReply({
        content: await interaction.t("ERRORS.COMMAND_FAILED"),
        ephemeral: true,
      });
    }
  },
};
