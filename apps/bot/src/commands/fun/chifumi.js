const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const logger = require("../../utils/logger");
const User = require("../../models/User");
const { credit, debit } = require("../../utils/wallet");
const GuildConfiguration = require("../../models/GuildConfiguration");

module.exports = {
  data: new SlashCommandBuilder()
    .setName("chifumi")
    .setDescription("Jouer au chifumi contre le bot")
    .setDescriptionLocalizations({
      "en-US": "Play rock-paper-scissors",
    })
    .addStringOption((option) =>
      option
        .setName("choix")
        .setDescription("Choisissez pierre, feuille ou ciseaux")
        .setDescriptionLocalizations({
          "en-US": "Choose rock, paper or scissors",
        })
        .setRequired(true)
        .addChoices(
          {
            name: "pierre",
            name_localizations: { "en-US": "rock" },
            value: "pierre",
          },
          {
            name: "feuille",
            name_localizations: { "en-US": "paper" },
            value: "feuille",
          },
          {
            name: "ciseaux",
            name_localizations: { "en-US": "scissors" },
            value: "ciseaux",
          },
        ),
    )
    .addMentionableOption((option) =>
      option
        .setName("opponent")
        .setDescription("Mentionnez un utilisateur pour jouer contre lui (optionnel)")
        .setDescriptionLocalizations({
          "en-US": "Mention a user to play against them (optional)",
        })
        .setRequired(false),
    )
    .addIntegerOption((option) =>
      option
        .setName("mise")
        .setDescription("Misez un montant (optionnel)")
        .setDescriptionLocalizations({
          "en-US": "Bet an amount (optional)",
        })
        .setRequired(false)
        .setMinValue(1),
    ),

  async execute(interaction) {
    const guildId = interaction.guild.id;
    const userChoice = interaction.options.getString("choix");
    const choices = ["pierre", "feuille", "ciseaux"];
    const botChoice = choices[Math.floor(Math.random() * choices.length)];
    const opponent = interaction.options.getMentionable("opponent");
    const betAmount = interaction.options.getInteger("mise") || 0;

    // Adversaire invalide : refusé avant tout débit
    if (opponent && opponent.id === interaction.user.id) {
      return interaction.reply({
        content: await interaction.t("FUN.CHIFUMI.ERRORS.SELF_OPPONENT"),
        ephemeral: true,
      });
    }

    if (opponent && opponent.user?.bot && opponent.id !== interaction.client.user.id) {
      return interaction.reply({
        content: await interaction.t("FUN.CHIFUMI.ERRORS.OTHER_BOT_OPPONENT"),
        ephemeral: true,
      });
    }

    // Gestion de la mise
    if (betAmount > 0) {
      const guildConfig = await GuildConfiguration.findOne({ guildId }).lean();
      if (guildConfig && guildConfig.gamblingEnabled === false) {
        return interaction.reply({
          content: "❌ Les paris d'argent sont désactivés sur ce serveur.",
          ephemeral: true,
        });
      }

      const maxAllowed = guildConfig?.gamblingMaxBet ?? 500;
      if (betAmount > maxAllowed) {
        return interaction.reply({
          content: `❌ La mise maximale autorisée est de **${maxAllowed.toLocaleString()} ${guildConfig?.currencySymbol || "$"}**.`,
          ephemeral: true,
        });
      }

      const userData = await User.findOne({
        guildId,
        userId: interaction.user.id,
      });

      if (!userData || (userData.balance || 0) < betAmount) {
        return interaction.reply({
          content: await interaction.t("FUN.CHIFUMI.ERRORS.INSUFFICIENT_FUNDS"),
          ephemeral: true,
        });
      }

      if (opponent && opponent.id !== interaction.user.id && !opponent.user?.bot) {
        const oppData = await User.findOne({ guildId, userId: opponent.id });
        if (!oppData || (oppData.balance || 0) < betAmount) {
          return interaction.reply({
            content: `❌ L'adversaire <@${opponent.id}> ne possède pas assez de fonds pour honorer ce pari de **${betAmount.toLocaleString()} ${guildConfig?.currencySymbol || "$"}** !`,
            ephemeral: true,
          });
        }
      }

      if (!(await debit(interaction.user.id, guildId, betAmount))) {
        return interaction.reply({
          content: await interaction.t("FUN.CHIFUMI.ERRORS.INSUFFICIENT_FUNDS"),
          ephemeral: true,
        });
      }
    }

    // Seule la mise de l'auteur est prélevée ici ; celle de l'adversaire l'est quand il joue.
    const refundUser = () => (betAmount > 0 ? credit(interaction.user.id, guildId, betAmount) : null);

    if (opponent && opponent.id !== interaction.client.user.id) {
      const filter = (m) => m.author.id === opponent.id;
      // Mises prélevées et pas encore réglées, à rendre si la partie n'aboutit pas
      let staked = betAmount > 0 ? [interaction.user.id] : [];

      try {
        await interaction.reply({
          content: await interaction.t("FUN.CHIFUMI.PVP.ASK", {
            opponent: `${opponent}`,
            betAmount,
          }),
        });

        const collected = await interaction.channel.awaitMessages({
          filter,
          max: 1,
          time: 30000,
          errors: ["time"],
        });

        const opponentChoice = collected.first().content.toLowerCase();
        if (!choices.includes(opponentChoice)) {
          staked = [];
          await refundUser();
          return interaction.followUp({
            content: await interaction.t("FUN.CHIFUMI.PVP.INVALID_CHOICE"),
          });
        }

        if (betAmount > 0) {
          if (!(await debit(opponent.id, guildId, betAmount))) {
            staked = [];
            await refundUser();
            return interaction.followUp({
              content: `❌ <@${opponent.id}> n'a plus les fonds nécessaires pour honorer ce pari. La mise a été remboursée.`,
            });
          }
          staked.push(opponent.id);
        }

        let result;

        if (userChoice === opponentChoice) {
          result = await interaction.t("FUN.CHIFUMI.RESULTS.DRAW");

          const toRefund = staked;
          staked = [];
          for (const playerId of toRefund) await credit(playerId, guildId, betAmount);

          const embed = new EmbedBuilder().setDescription(
            await interaction.t("FUN.CHIFUMI.PVP.DRAW_REFUND", {
              user: interaction.user.username,
              opponent: opponent.user.username,
              betAmount,
            }),
          );
          await interaction.followUp({ embeds: [embed] });
        } else if (
          (userChoice === "pierre" && opponentChoice === "ciseaux") ||
          (userChoice === "feuille" && opponentChoice === "pierre") ||
          (userChoice === "ciseaux" && opponentChoice === "feuille")
        ) {
          result = await interaction.t("FUN.CHIFUMI.PVP.USER_WINS", {
            user: interaction.user.username,
          });

          staked = [];
          if (betAmount > 0) await credit(interaction.user.id, guildId, betAmount * 2);

          const embed = new EmbedBuilder().setDescription(
            await interaction.t("FUN.CHIFUMI.PVP.WIN_REWARD", {
              winner: interaction.user.username,
              loser: opponent.user.username,
              amount: betAmount * 2,
            }),
          );
          await interaction.followUp({ embeds: [embed] });
        } else {
          result = await interaction.t("FUN.CHIFUMI.PVP.USER_WINS", {
            user: opponent.user.username,
          });

          staked = [];
          if (betAmount > 0) await credit(opponent.id, guildId, betAmount * 2);

          const embed = new EmbedBuilder().setDescription(
            await interaction.t("FUN.CHIFUMI.PVP.WIN_REWARD", {
              winner: opponent.user.username,
              loser: interaction.user.username,
              amount: betAmount * 2,
            }),
          );
          await interaction.followUp({ embeds: [embed] });
        }

        const embed = new EmbedBuilder()
          .setColor("#0099ff")
          .setTitle(await interaction.t("FUN.CHIFUMI.TITLE"))
          .addFields(
            {
              name: await interaction.t("FUN.CHIFUMI.PVP.USER_CHOICE", {
                user: interaction.user.username,
              }),
              value: userChoice,
              inline: true,
            },
            {
              name: await interaction.t("FUN.CHIFUMI.PVP.USER_CHOICE", {
                user: opponent.user.username,
              }),
              value: opponentChoice,
              inline: true,
            },
            {
              name: await interaction.t("FUN.CHIFUMI.RESULT_LABEL"),
              value: result,
              inline: false,
            },
          )
          .setTimestamp();

        return interaction.followUp({ embeds: [embed] });
      } catch (e) {
        logger.error(e);
        for (const playerId of staked) await credit(playerId, guildId, betAmount);
        return interaction.followUp({
          content: await interaction.t("FUN.CHIFUMI.PVP.TIMEOUT"),
        });
      }
    }

    // Jeu contre le bot
    let result;

    if (userChoice === botChoice) {
      result = await interaction.t("FUN.CHIFUMI.RESULTS.DRAW");
      await refundUser();
    } else if (
      (userChoice === "pierre" && botChoice === "ciseaux") ||
      (userChoice === "feuille" && botChoice === "pierre") ||
      (userChoice === "ciseaux" && botChoice === "feuille")
    ) {
      result = await interaction.t("FUN.CHIFUMI.RESULTS.YOU_WIN");
      if (betAmount > 0) await credit(interaction.user.id, guildId, betAmount * 2); // Gain mise x2
    } else {
      result = await interaction.t("FUN.CHIFUMI.RESULTS.BOT_WINS");
    }

    const embed = new EmbedBuilder()
      .setColor("#0099ff")
      .setTitle(await interaction.t("FUN.CHIFUMI.TITLE"))
      .addFields(
        {
          name: await interaction.t("FUN.CHIFUMI.BOT.USER_CHOICE"),
          value: userChoice,
          inline: true,
        },
        {
          name: await interaction.t("FUN.CHIFUMI.BOT.BOT_CHOICE"),
          value: botChoice,
          inline: true,
        },
        {
          name: await interaction.t("FUN.CHIFUMI.RESULT_LABEL"),
          value: result,
          inline: false,
        },
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  },
};
