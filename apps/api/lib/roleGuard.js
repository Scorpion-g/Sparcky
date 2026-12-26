import axios from "axios"
import { isAdministrator, isSnowflake } from "./discordGuard.js"
import { PERMISSION_ERRORS } from "./permissionErrors.js"

async function fetchFromBot(path) {
  const res = await axios.get(`https://discord.com/api/v10${path}`, {
    headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` }
  })
  return res.data
}

function highestPosition(member, rolesById) {
  return Math.max(0, ...member.roles.map(id => rolesById.get(id)?.position ?? 0))
}

async function findRoleError(req, roleIds) {
  if (!roleIds.every(isSnowflake)) return PERMISSION_ERRORS.ROLE_INVALID

  const { guildId } = req.params
  const isOwner = Boolean(req.discordGuild.owner)
  const { id: botId } = await fetchFromBot("/users/@me")
  const [roles, botMember, author] = await Promise.all([
    fetchFromBot(`/guilds/${guildId}/roles`),
    fetchFromBot(`/guilds/${guildId}/members/${botId}`),
    isOwner ? null : fetchFromBot(`/guilds/${guildId}/members/${req.user.id}`)
  ])

  const rolesById = new Map(roles.map(r => [r.id, r]))
  const botPosition = highestPosition(botMember, rolesById)
  const authorPosition = isOwner ? Infinity : highestPosition(author, rolesById)

  for (const id of roleIds) {
    const role = rolesById.get(id)
    if (!role) return PERMISSION_ERRORS.ROLE_INVALID
    if (role.managed || id === guildId) return PERMISSION_ERRORS.ROLE_MANAGED
    if (role.position >= botPosition) return PERMISSION_ERRORS.ROLE_ABOVE_BOT
    if (role.position >= authorPosition) return PERMISSION_ERRORS.ROLE_ABOVE_YOU
  }
  return null
}

/**
 * Vérifie que l'utilisateur peut faire distribuer ces rôles par le bot : sans ce contrôle,
 * « Gérer le serveur » suffirait à obtenir un rôle supérieur au sien.
 * Répond à la requête et renvoie false en cas de refus.
 */
export async function ensureRolesGrantable(req, res, roleIds) {
  if (roleIds.length === 0) return true
  try {
    const error = await findRoleError(req, roleIds)
    if (!error) return true
    res.status(403).json({ error })
  } catch (err) {
    console.error("ensureRolesGrantable error:", err?.message)
    res.status(502).json({ error: PERMISSION_ERRORS.DISCORD_UNAVAILABLE })
  }
  return false
}

/** Exige la permission Administrateur, comme /rcon. Répond et renvoie false en cas de refus. */
export function ensureAdministrator(req, res) {
  if (isAdministrator(req.discordGuild)) return true
  res.status(403).json({ error: PERMISSION_ERRORS.ADMIN_ONLY })
  return false
}
