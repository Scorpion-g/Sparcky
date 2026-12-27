const { PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");
const { listWarnHistory } = require("@sparcky/database");
const Warn = require("../../models/Warn");
const { COLORS, createSparkyEmbed } = require("../../utils/theme");

const ENTRIES_PER_PAGE = 10;
const MAX_DISPLAYED_REASON = 200;

const truncate = (text) =>
  text.length > MAX_DISPLAYED_REASON ? `${text.slice(0, MAX_DISPLAYED_REASON - 1)}…` : text;

async function formatEntry(interaction, { type, count, reason, moderatorName, date }) {
  const label = await interaction.t(`MODERATION.WARNS.${type === "unwarn" ? "REMOVED" : "ADDED"}`, { count });
  const details = date
    ? await interaction.t("MODERATION.WARNS.BY", {
        date: `<t:${Math.floor(new Date(date).getTime() / 1000)}:f>`,
        moderator: moderatorName || "?",
      })
    : await interaction.t("MODERATION.WARNS.UNDATED");
  return `${label} • ${details}\n> ${truncate(reason.replace(/\s+/g, " ")) || (await interaction.t("COMMON.DEFAULT_REASON"))}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName("warns")
    .setDescription("Voir l'historique des avertissements d'un membre")
    .setDescriptionLocalizations({
      "en-US": "Show a member's warning history",
    })
    .addUserOption((option) =>
      option
        .setName("membre")
        .setDescription("Membre à consulter, même s'il a quitté le serveur")
        .setDescriptionLocalizations({
          "en-US": "Member to look up, even if they left the server",
        })
        .setRequired(true),
    )
    .addIntegerOption((option) =>
      option
        .setName("page")
        .setDescription("Page de l'historique")
        .setDescriptionLocalizations({
          "en-US": "History page",
        })
        .setMinValue(1)
        .setRequired(false),
    )
    .setDefaultMemberPermissions(BigInt(PermissionFlagsBits.KickMembers)),

  /**
   * @param {import("discord.js").ChatInputCommandInteraction} interaction
   */
  async execute(interaction) {
    const user = interaction.options.getUser("membre");
    await interaction.deferReply({ ephemeral: true });

    const warnDoc = await Warn.findOne({ userId: user.id, guildId: interaction.guild.id }).lean();
    const history = listWarnHistory(warnDoc);
    if (history.length === 0) {
      return interaction.editReply(await interaction.t("MODERATION.WARNS.EMPTY", { member: `${user}` }));
    }

    const pageCount = Math.ceil(history.length / ENTRIES_PER_PAGE);
    const page = Math.min(interaction.options.getInteger("page") || 1, pageCount);
    const entries = history.slice((page - 1) * ENTRIES_PER_PAGE, page * ENTRIES_PER_PAGE);
    const lines = await Promise.all(entries.map((entry) => formatEntry(interaction, entry)));

    const embed = createSparkyEmbed({
      title: await interaction.t("MODERATION.WARNS.TITLE", { user: user.tag }),
      description: `${await interaction.t("MODERATION.WARNS.ACTIVE", { count: warnDoc.warn })}\n\n${lines.join("\n")}`,
      color: warnDoc.warn > 0 ? COLORS.WARNING : COLORS.SUCCESS,
      footerText: await interaction.t("MODERATION.WARNS.PAGE", { page, pageCount }),
    });
    return interaction.editReply({ embeds: [embed] });
  },
};
