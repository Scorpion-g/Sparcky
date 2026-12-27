const { EmbedBuilder } = require("discord.js");
const logger = require("./logger");
const GuildConfiguration = require("../models/GuildConfiguration");
const {
  FETCH_TIMEOUT_MS,
  MAX_VIDEO_AGE_MS,
  MAX_VIDEOS_PER_CHECK,
  PERMANENT_DISCORD_ERRORS,
} = require("../data/socialAlertConfig");

/**
 * Résout un handle YouTube (@nom), une URL ou un ID de chaîne vers le channelId et le titre
 */
async function resolveYouTubeChannel(input) {
  if (!input || typeof input !== "string") return null;
  const trimmed = input.trim();

  // Si c'est déjà un channelId YouTube (commence par UC et 24 chars)
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(trimmed)) {
    try {
      const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${trimmed}`);
      if (feedRes.ok) {
        const xml = await feedRes.text();
        const titleMatch = xml.match(/<title>([^<]+)<\/title>/);
        return {
          channelId: trimmed,
          channelTitle: titleMatch ? titleMatch[1] : trimmed,
          channelHandle: trimmed
        };
      }
    } catch (e) {
      logger.warn(`[YOUTUBE_RESOLVE] Erreur vérification channelId direct: ${e?.message}`);
    }
  }

  // Si c'est une URL ou un handle @...
  let handle = trimmed;
  if (handle.includes("youtube.com/")) {
    const parts = handle.split("youtube.com/");
    handle = parts[1]?.split(/[?/#]/)[0] || handle;
  }
  if (!handle.startsWith("@") && !handle.startsWith("channel/")) {
    handle = `@${handle}`;
  }

  try {
    const url = handle.startsWith("channel/")
      ? `https://www.youtube.com/${handle}`
      : `https://www.youtube.com/${handle}`;

    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }
    });
    if (!res.ok) return null;
    const html = await res.text();

    const rssMatch = html.match(/feeds\/videos\.xml\?channel_id=([^"]+)/);
    const channelId = rssMatch ? rssMatch[1] : null;
    if (!channelId) return null;

    // Récupérer le titre
    const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
    let channelTitle = handle;
    if (feedRes.ok) {
      const xml = await feedRes.text();
      const titleMatch = xml.match(/<title>([^<]+)<\/title>/);
      if (titleMatch) channelTitle = titleMatch[1];
    }

    return {
      channelId,
      channelTitle,
      channelHandle: handle
    };
  } catch (err) {
    logger.error(`[YOUTUBE_RESOLVE] Erreur résolution YouTube (${input}): ${err?.message}`);
    return null;
  }
}

/**
 * Récupère les vidéos d'un flux YouTube, de la plus récente à la plus ancienne
 */
async function fetchYouTubeVideos(channelId) {
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const channelTitle = xml.match(/<title>([^<]+)<\/title>/)?.[1] || "YouTube";

    return xml
      .split("<entry>")
      .slice(1)
      .map((entry) => ({
        videoId: entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1],
        title: entry.match(/<title>([^<]+)<\/title>/)?.[1],
        published: new Date(entry.match(/<published>([^<]+)<\/published>/)?.[1] ?? NaN)
      }))
      .filter(({ videoId, published }) => videoId && !Number.isNaN(published.getTime()))
      .sort((a, b) => b.published - a.published)
      .map(({ videoId, title, published }) => ({
        channelTitle,
        videoId,
        videoTitle: title || "Nouvelle vidéo",
        published,
        url: `https://youtu.be/${videoId}`,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
      }));
  } catch (err) {
    logger.warn(`[YOUTUBE_FEED] Erreur flux ${channelId}: ${err?.message}`);
    return [];
  }
}

/**
 * Vérifie le statut d'un stream Twitch via GQL public Twitch
 */
async function fetchTwitchStream(streamerLogin) {
  try {
    const login = streamerLogin.toLowerCase().trim();
    const query = `query { user(login: "${login}") { id displayName profileImageURL(width: 300) stream { id title game { name } viewersCount previewImageURL(width: 640, height: 360) } } }`;

    const res = await fetch("https://gql.twitch.tv/gql", {
      method: "POST",
      headers: {
        "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (!res.ok) return null;
    const json = await res.json();
    const user = json?.data?.user;
    if (!user) return null;

    const stream = user.stream;
    return {
      streamerLogin: login,
      streamerName: user.displayName || login,
      avatarUrl: user.profileImageURL || null,
      isLive: Boolean(stream),
      streamId: stream ? stream.id : null,
      title: stream?.title || null,
      game: stream?.game?.name || "Just Chatting",
      viewers: stream?.viewersCount || 0,
      previewUrl: stream?.previewImageURL || null,
      url: `https://twitch.tv/${login}`
    };
  } catch (err) {
    logger.warn(`[TWITCH_API] Erreur statut Twitch (${streamerLogin}): ${err?.message}`);
    return null;
  }
}

const mentionPrefix = (roleId) => {
  if (!roleId) return "";
  return roleId === "everyone" ? "@everyone\n" : `<@&${roleId}>\n`;
};

/**
 * Envoie une alerte.
 * @returns {Promise<boolean>} false seulement si l'envoi mérite un nouvel essai
 */
async function sendAlert(guild, discordChannelId, message) {
  const channel = guild.channels.cache.get(discordChannelId);
  if (!channel?.isTextBased()) return true;
  try {
    await channel.send(message);
    return true;
  } catch (err) {
    logger.warn(`[SOCIAL] Alerte non envoyée dans #${channel.name}: ${err?.message}`);
    return PERMANENT_DISCORD_ERRORS.includes(err?.code);
  }
}

/** Met à jour une seule alerte, sans écraser ce que le panel modifie au même moment. */
function saveAlertState(guildId, platform, alertId, state) {
  const $set = Object.fromEntries(
    Object.entries(state).map(([field, value]) => [`integrations.${platform}.$.${field}`, value])
  );
  return GuildConfiguration.updateOne({ guildId, [`integrations.${platform}.id`]: alertId }, { $set });
}

/** Vidéos à annoncer, de la plus ancienne à la plus récente. */
function selectNewVideos(videos, { lastVideoId, lastPublishedAt }, now = Date.now()) {
  // Anciennes alertes, enregistrées sans date : on se repère à la dernière vidéo connue
  const since = lastPublishedAt ?? videos.find((v) => v.videoId === lastVideoId)?.published;
  if (!since) return [];
  return videos
    .filter((v) => v.videoId !== lastVideoId && v.published > new Date(since) && now - v.published < MAX_VIDEO_AGE_MS)
    .slice(0, MAX_VIDEOS_PER_CHECK)
    .reverse();
}

function buildYouTubeMessage(yt, video) {
  const text = (yt.customMessage || "🎬 **Nouvelle vidéo de {author} !**\n\n📌 **{title}**\n👉 {url}")
    .replace(/\{author\}/g, () => video.channelTitle)
    .replace(/\{title\}/g, () => video.videoTitle)
    .replace(/\{url\}/g, () => video.url);
  const embed = new EmbedBuilder()
    .setColor(0xFF0000)
    .setTitle(video.videoTitle)
    .setURL(video.url)
    .setAuthor({
      name: video.channelTitle,
      iconURL: "https://www.youtube.com/s/desktop/f71fb3f4/img/favicon_144x144.png"
    })
    .setImage(video.thumbnailUrl)
    .setFooter({ text: "Sparcky • Alerte Vidéo YouTube" })
    .setTimestamp(video.published);
  return { content: `${mentionPrefix(yt.roleId)}${text}`, embeds: [embed] };
}

function buildTwitchMessage(tw, status) {
  const text = (tw.customMessage || "🔴 **{streamer} est en direct sur Twitch !**\n\n🎮 Jeu : **{game}**\n📌 **{title}**\n👉 {url}")
    .replace(/\{streamer\}/g, () => status.streamerName)
    .replace(/\{game\}/g, () => status.game)
    .replace(/\{title\}/g, () => status.title || "En direct")
    .replace(/\{url\}/g, () => status.url);
  const embed = new EmbedBuilder()
    .setColor(0x9146FF)
    .setTitle(status.title || `Live de ${status.streamerName}`)
    .setURL(status.url)
    .setAuthor({ name: status.streamerName, iconURL: status.avatarUrl || undefined, url: status.url })
    .addFields(
      { name: "🎮 Jeu", value: status.game || "Inconnu", inline: true },
      { name: "👥 Spectateurs", value: `${status.viewers}`, inline: true }
    )
    .setFooter({ text: "Sparcky • Alerte Stream Twitch" })
    .setTimestamp();
  if (status.previewUrl) embed.setImage(`${status.previewUrl}?t=${Date.now()}`);
  return { content: `${mentionPrefix(tw.roleId)}${text}`, embeds: [embed] };
}

async function checkYouTubeAlert(guild, yt) {
  const videos = await fetchYouTubeVideos(yt.channelId);
  if (!videos.length) return;
  const save = (video) =>
    saveAlertState(guild.id, "youtube", yt.id, { lastVideoId: video.videoId, lastPublishedAt: video.published });

  // Première vérification, ou repère perdu : mémoriser sans alerte rétroactive
  const hasReference = yt.lastPublishedAt || videos.some((v) => v.videoId === yt.lastVideoId);
  if (!hasReference) return save(videos[0]);

  for (const video of selectNewVideos(videos, yt)) {
    const isHandled = await sendAlert(guild, yt.discordChannelId, buildYouTubeMessage(yt, video));
    if (!isHandled) return; // l'état n'avance pas : nouvel essai au prochain passage
    await save(video);
    logger.info(`[YOUTUBE] Vidéo ${video.videoId} de ${video.channelTitle} traitée sur ${guild.name}`);
  }
}

async function checkTwitchAlert(guild, tw) {
  const status = await fetchTwitchStream(tw.streamerLogin);
  if (!status) return;

  if (!status.isLive) {
    if (tw.isLive) await saveAlertState(guild.id, "twitch", tw.id, { isLive: false });
    return;
  }
  // Une coupure brève garde le même identifiant de stream : pas de seconde alerte
  if (status.streamId !== tw.lastStreamId) {
    const isHandled = await sendAlert(guild, tw.discordChannelId, buildTwitchMessage(tw, status));
    if (!isHandled) return;
    logger.info(`[TWITCH] Stream de ${status.streamerName} traité sur ${guild.name}`);
  } else if (tw.isLive) {
    return;
  }
  await saveAlertState(guild.id, "twitch", tw.id, { isLive: true, lastStreamId: status.streamId });
}

let isChecking = false;

/**
 * Routine principale vérifiant toutes les alertes YouTube & Twitch pour tous les serveurs
 */
async function checkSocialIntegrations(client) {
  if (isChecking) return; // passage précédent encore en cours : évite les alertes en double
  isChecking = true;
  try {
    const configs = await GuildConfiguration.find({
      $or: [
        { "integrations.youtube.0": { $exists: true } },
        { "integrations.twitch.0": { $exists: true } }
      ]
    }).lean();

    for (const cfg of configs) {
      const guild = client.guilds.cache.get(cfg.guildId);
      if (!guild) continue;

      const checks = [
        ...(cfg.integrations.youtube || [])
          .filter((yt) => yt.enabled && yt.channelId && yt.discordChannelId)
          .map((yt) => () => checkYouTubeAlert(guild, yt)),
        ...(cfg.integrations.twitch || [])
          .filter((tw) => tw.enabled && tw.streamerLogin && tw.discordChannelId)
          .map((tw) => () => checkTwitchAlert(guild, tw))
      ];
      for (const check of checks) {
        // Une alerte en erreur ne doit pas bloquer les suivantes
        await check().catch((err) => logger.error(`[SOCIAL] Erreur sur ${guild.name}: ${err?.message}`));
      }
    }
  } catch (err) {
    logger.error(`[SOCIAL_INTEGRATIONS] Erreur cycle vérification: ${err?.message}`);
  } finally {
    isChecking = false;
  }
}

module.exports = {
  resolveYouTubeChannel,
  fetchYouTubeVideos,
  fetchTwitchStream,
  selectNewVideos,
  checkSocialIntegrations
};
