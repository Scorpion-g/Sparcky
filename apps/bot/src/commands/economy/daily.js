const { SlashCommandBuilder } = require("discord.js");
const User = require("../../models/User");
const GuildConfiguration = require("../../models/GuildConfiguration");
const { claimTimedReward } = require("../../utils/wallet");
const logger = require("../../utils/logger");
const { incrementQuestProgress } = require("../../utils/questUtils");

const dailyAmount = 500;

module.exports = {
  data: new SlashCommandBuilder()
    .setName("daily")
    .setDescription("Récupérer votre récompense journalière de 500 $.")
    .setDescriptionLocalizations({
      "en-US": "Claim your daily reward of $500.",
    }),
  async execute(interaction) {
    if (!interaction.inGuild()) {
      await interaction.reply({
        content: await interaction.t("ERRORS.GUILD_ONLY"),
        ephemeral: true,
      });
      return;
    }

    try {
      const guildConfig = await GuildConfiguration.findOne({ guildId: interaction.guild.id }).lean();
      if (guildConfig && guildConfig.economyEnabled === false) {
        return interaction.reply({
          content: "❌ Le système d'économie est actuellement désactivé sur ce serveur.",
          ephemeral: true,
        });
      }

      await interaction.deferReply();
      const dailyAmount = guildConfig?.dailyAmount ?? 500;
      const currencySymbol = guildConfig?.currencySymbol || "$";

      const query = {
        userId: interaction.member.id,
        guildId: interaction.guild.id,
      };

      let user = await User.findOne(query);

      if (user && user.lastDaily) {
        const lastDailyDate = new Date(user.lastDaily).toDateString();
        const currentDate = new Date().toDateString();

        if (lastDailyDate === currentDate) {
          await interaction.editReply(
            `⏳ Vous avez déjà récupéré votre récompense aujourd'hui ! Revenez demain.`
          );
          return;
        }
      }

      // Détection du statut VIP pour doubler la récompense quotidienne
      const isVip = Boolean(
        interaction.member?.roles?.cache?.some(r => {
          const n = r.name.toLowerCase();
          return n.includes("vip") || n.includes("personnage important") || n.includes("légende");
        })
      );
      const effectiveAmount = isVip ? Math.round(dailyAmount * 2) : dailyAmount;

      // Réclamable si la dernière récompense date d'avant aujourd'hui minuit
      const endOfYesterday = new Date(new Date().setHours(0, 0, 0, 0) - 1);
      user = await claimTimedReward(query.userId, query.guildId, "lastDaily", endOfYesterday, effectiveAmount);
      if (!user) {
        await interaction.editReply(
          `⏳ Vous avez déjà récupéré votre récompense aujourd'hui ! Revenez demain.`
        );
        return;
      }

      // Progression Quête Journalière ("daily")
      incrementQuestProgress(interaction.member.id, interaction.guild.id, "daily", 1).catch(() => {});

      const vipBonusNotice = isVip ? " *(⭐ Bonus VIP x2 appliqué !)*" : "";
      await interaction.editReply(
        `🎉 Vous avez reçu votre récompense quotidienne de **${effectiveAmount} ${currencySymbol}**${vipBonusNotice} !\n💰 Nouveau solde : **${user.balance} ${currencySymbol}**.`
      );
    } catch (error) {
      logger.error(`Il y a une erreur avec /daily : ${error}`);
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(
          await interaction.t("ERRORS.COMMAND_FAILED"),
        );
      } else {
        await interaction.reply({
          content: await interaction.t("ERRORS.COMMAND_FAILED"),
          ephemeral: true,
        });
      }
    }
  },
};
