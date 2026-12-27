const { EmbedBuilder } = require("discord.js");
const GuildConfiguration = require("../models/GuildConfiguration");
const logger = require("./logger");
const { t } = require("./t");

const MAX_TEXT_LENGTH = 1000;

const truncate = (text) => (text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH - 1)}…` : text);

/**
 * Publie un événement dans le salon de logs du serveur, si cette catégorie est active.
 * @param {import("discord.js").Guild} guild
 * @param {"messages"|"members"|"roles"} category
 * @param {(translate: (key: string, vars?: object) => Promise<string>) => Promise<{
 *   color: number, title: string, description: string, user?: import("discord.js").User,
 *   fields?: { name: string, value: string, inline?: boolean }[]
 * }>} build
 * @param {string} [sourceChannelId] salon de l'événement ; ignoré si c'est le salon de logs lui-même
 */
async function sendServerLog(guild, category, build, sourceChannelId) {
  try {
    const config = await GuildConfiguration.findOne({ guildId: guild.id }, { serverLogs: 1 }).lean();
    const settings = config?.serverLogs;
    if (!settings?.channelId || settings[category] === false || settings.channelId === sourceChannelId) return;
    const channel = guild.channels.cache.get(settings.channelId);
    if (!channel?.isTextBased()) return;

    const { color, title, description, user, fields = [] } = await build((key, vars) =>
      t({ guildId: guild.id }, `SERVER_LOGS.${key}`, vars),
    );
    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(title)
      .setDescription(description)
      .addFields(fields.filter(({ value }) => value).map((field) => ({ ...field, value: truncate(field.value) })))
      .setTimestamp();
    if (user) embed.setAuthor({ name: user.tag, iconURL: user.displayAvatarURL() }).setFooter({ text: `ID : ${user.id}` });

    await channel.send({ embeds: [embed] });
  } catch (err) {
    logger.warn(`[SERVER_LOG] Événement "${category}" non publié sur ${guild.id}: ${err?.message}`);
  }
}

module.exports = { sendServerLog };
