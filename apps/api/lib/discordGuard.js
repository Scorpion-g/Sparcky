import axios from "axios"
import { createHash } from "node:crypto"

const DISCORD_PERM_ADMINISTRATOR = 1n << 3n
const DISCORD_PERM_MANAGE_GUILD = 1n << 5n
const GUILDS_TTL_MS = 30_000

// hash du token Discord -> { expiresAt, promise }
const guildsCache = new Map()

export function isSnowflake(value) {
  return typeof value === "string" && /^\d{17,20}$/.test(value)
}

export function checkAdmin(guild) {
  if (guild?.owner) return true
  try {
    const perms = BigInt(guild?.permissions ?? "0")
    return (perms & (DISCORD_PERM_ADMINISTRATOR | DISCORD_PERM_MANAGE_GUILD)) !== 0n
  } catch {
    return false
  }
}

/**
 * Serveurs Discord de l'utilisateur. Les appels simultanés partagent la même
 * requête : le panel charge plusieurs endpoints à la fois et Discord limite fortement cette route.
 */
export function fetchUserGuilds(accessToken) {
  const now = Date.now()
  for (const [key, entry] of guildsCache) {
    if (entry.expiresAt <= now) guildsCache.delete(key)
  }

  const key = createHash("sha256").update(String(accessToken)).digest("hex")
  const cached = guildsCache.get(key)
  if (cached) return cached.promise

  const promise = axios
    .get("https://discord.com/api/users/@me/guilds", {
      headers: { Authorization: `Bearer ${accessToken}` }
    })
    .then(res => (Array.isArray(res.data) ? res.data : []))

  guildsCache.set(key, { expiresAt: now + GUILDS_TTL_MS, promise })
  // Ne jamais conserver un échec
  promise.catch(() => guildsCache.delete(key))
  return promise
}

/** Vrai si le salon existe et appartient bien à ce serveur. */
export async function isGuildChannel(guildId, channelId, botToken) {
  if (!isSnowflake(channelId)) return false
  try {
    const res = await axios.get(`https://discord.com/api/v10/channels/${channelId}`, {
      headers: { Authorization: `Bot ${botToken}` }
    })
    return res.data?.guild_id === guildId
  } catch (err) {
    if ([400, 403, 404].includes(err?.response?.status)) return false
    throw err
  }
}
