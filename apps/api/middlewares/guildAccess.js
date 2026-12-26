import { checkAdmin, fetchUserGuilds, isGuildChannel } from "../lib/discordGuard.js"

/** Exige que l'utilisateur connecté gère le serveur :guildId (à placer après `authenticate`). */
export async function requireGuildAdmin(req, res, next) {
  const accessToken = req.user?.access_token
  if (!accessToken) {
    return res.status(401).json({ error: "Session Discord expirée, veuillez vous reconnecter." })
  }

  let guilds
  try {
    guilds = await fetchUserGuilds(accessToken)
  } catch (err) {
    if ([401, 403].includes(err?.response?.status)) {
      return res.status(401).json({ error: "Session Discord expirée, veuillez vous reconnecter." })
    }
    console.error("requireGuildAdmin error:", err?.message)
    return res.status(502).json({ error: "Impossible de vérifier vos permissions auprès de Discord." })
  }

  const guild = guilds.find(g => g.id === req.params.guildId)
  if (!guild || !checkAdmin(guild)) {
    return res.status(403).json({ error: "Vous n'avez pas la permission de gérer ce serveur." })
  }
  req.discordGuild = guild
  next()
}

/** Refuse un salon (channelId du corps ou de l'URL) qui n'appartient pas au serveur :guildId. */
export async function requireGuildChannel(req, res, next) {
  const channelId = req.params.channelId ?? req.body?.channelId
  const token = process.env.DISCORD_BOT_TOKEN
  // Champ ou token absent : la route renvoie déjà l'erreur adaptée
  if (!channelId || !token) return next()

  try {
    if (await isGuildChannel(req.params.guildId, channelId, token)) return next()
  } catch (err) {
    console.error("requireGuildChannel error:", err?.message)
    return res.status(502).json({ error: "Impossible de vérifier ce salon auprès de Discord." })
  }
  return res.status(400).json({ error: "Ce salon n'appartient pas à ce serveur." })
}
