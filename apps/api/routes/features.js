import express from "express"
import { ObjectId } from "mongodb"
import { authenticate } from "../middlewares/auth.js"
import { getDb } from "../lib/mongo.js"
import { CURRENT_VERSION, listWarnHistory, pushWarnHistory, drawWinners, reclaimCoinsUpdate, lockDistribution, whenNotDistributing, UNLOCK_DISTRIBUTION, getChangelog, GITHUB_REPO, getGitHubReleaseUrl } from "@sparcky/database"
import axios from "axios"
import { resolveDiscordUser } from "../lib/discordResolver.js"
import { getGuildConfig } from "../lib/guildConfigRepo.js"
import { isGuildChannel, isSnowflake } from "../lib/discordGuard.js"
import { isBotOwner } from "../lib/owners.js"
import { closeTicketWithBot } from "../lib/botClient.js"
import { ensureRolesGrantable } from "../lib/roleGuard.js"
import { requireGuildChannel } from "../middlewares/guildAccess.js"
import { verifyGithubSignature } from "../middlewares/webhooks.js"

const router = express.Router()

function getBotToken() {
  return process.env.DISCORD_BOT_TOKEN
}

// ==========================================
// MODULE 3 : GESTION DES TICKETS
// ==========================================
router.get("/guilds/:guildId/tickets", authenticate, async (req, res) => {
  const { guildId } = req.params

  try {
    const db = await getDb()
    const settings = await db.collection("ticketsettings").findOne({ guildId })

    let openTickets = []
    const token = getBotToken()

    if (settings?.ticketCategoryId && token) {
      try {
        const chRes = await axios.get(`https://discord.com/api/guilds/${guildId}/channels`, {
          headers: { Authorization: `Bot ${token}` }
        })
        if (Array.isArray(chRes.data)) {
          openTickets = chRes.data
            .filter(c => c.parent_id === settings.ticketCategoryId && c.name?.startsWith("ticket-"))
            .map(c => ({
              id: c.id,
              name: c.name,
              topic: c.topic || null,
              position: c.position
            }))
        }
      } catch (err) {
        console.warn("Erreur récupération salons tickets Discord:", err?.message)
      }
    }

    return res.json({
      guildId,
      settings: settings || null,
      openTickets
    })
  } catch (err) {
    console.error("GET /api/guilds/:guildId/tickets error:", err)
    return res.status(500).json({ error: "Impossible de charger les tickets" })
  }
})

// Envoyer ou renvoyer le panneau interactif de tickets sur Discord
router.post("/guilds/:guildId/tickets/send-panel", authenticate, requireGuildChannel, async (req, res) => {
  const { guildId } = req.params
  const {
    channelId,
    title = "🎫 Système de Ticket",
    description = "Si tu as besoin d'aide ouvre un ticket correspondant à ta demande",
    color = "#0099FF",
    supportRoleId,
    ticketCategoryId,
    logChannelId,
    types = ["suggestion", "partenariats", "problème", "autre"]
  } = req.body || {}

  if (!channelId) {
    return res.status(400).json({ error: "Salon Discord (channelId) requis" })
  }

  const token = getBotToken()
  if (!token) return res.status(500).json({ error: "DISCORD_BOT_TOKEN manquant" })

  try {
    const hex = color.replace("#", "")
    const colorInt = Number.parseInt(hex, 16) || 0x0099ff

    const cleanTypes = Array.isArray(types) && types.length > 0
      ? types.map(t => String(t).trim()).filter(Boolean)
      : ["suggestion", "partenariats", "problème", "autre"]

    // Composant Menu Déroulant (StringSelectMenu = type 3)
    const selectMenu = {
      type: 3,
      custom_id: "ticket_menu",
      placeholder: "Sélectionnez le type de ticket",
      min_values: 1,
      max_values: 1,
      options: cleanTypes.map(t => ({
        label: t,
        value: t,
        description: `Ouvrir un ticket ${t}`,
        emoji: { name: "🎫" }
      }))
    }

    const actionRow = {
      type: 1, // ActionRow
      components: [selectMenu]
    }

    const embed = {
      title,
      description,
      color: colorInt,
      footer: { text: "God_Sparky • Support & Assistance" },
      timestamp: new Date().toISOString()
    }

    // Envoi du message sur Discord dans le salon spécifié
    const discordRes = await axios.post(
      `https://discord.com/api/channels/${channelId}/messages`,
      { embeds: [embed], components: [actionRow] },
      { headers: { Authorization: `Bot ${token}` } }
    )

    // Enregistrement en base de données dans ticketsettings
    const db = await getDb()
    await db.collection("ticketsettings").updateOne(
      { guildId },
      {
        $set: {
          guildId,
          panelChannelId: channelId,
          panelMessageId: discordRes.data?.id || null,
          supportRoleId: supportRoleId || null,
          ticketCategoryId: ticketCategoryId || null,
          logChannelId: logChannelId || null,
          ticketTypes: cleanTypes,
          updatedAt: new Date()
        }
      },
      { upsert: true }
    )

    return res.json({ success: true, messageId: discordRes.data?.id, channelId })
  } catch (err) {
    console.error("POST /api/guilds/:guildId/tickets/send-panel error:", err?.response?.data || err?.message)
    return res.status(err?.response?.status || 500).json({
      error: err?.response?.data?.message || "Impossible d'envoyer le panneau sur Discord"
    })
  }
})

// Fermer un salon de ticket depuis le web
router.delete("/guilds/:guildId/tickets/:channelId", authenticate, requireGuildChannel, async (req, res) => {
  const { guildId, channelId } = req.params

  try {
    await closeTicketWithBot({ guildId, channelId, closedBy: req.user.username })
    return res.json({ success: true, channelId })
  } catch (err) {
    console.error("DELETE tickets/:channelId error:", err?.message)
    return res.status(err?.response?.status === 409 ? 409 : 502).json({
      error: err?.response?.data?.error || "Le bot n'a pas pu fermer le ticket. Réessayez dans un instant."
    })
  }
})

// ==========================================
// MODULE 4 : EMBED BUILDER (ENVOI D'ANNONCES)
// ==========================================
router.post("/guilds/:guildId/embed", authenticate, requireGuildChannel, async (req, res) => {
  const { guildId } = req.params
  const {
    channelId,
    title,
    description,
    color = "#6366F1",
    image,
    thumbnail,
    footer,
    fields,
    author,
    authorIcon
  } = req.body || {}

  const hasDesc = Boolean(description && String(description).trim())
  const hasFields = Array.isArray(fields) && fields.some(f => f && String(f.name || "").trim() && String(f.value || "").trim())
  const hasTitle = Boolean(title && String(title).trim())
  const hasImage = Boolean(image && String(image).startsWith("http"))

  if (!channelId || (!hasDesc && !hasFields && !hasTitle && !hasImage)) {
    return res.status(400).json({ error: "Le salon Discord et au moins un titre, une description, un champ ou une image sont obligatoires." })
  }

  const token = getBotToken()
  if (!token) return res.status(500).json({ error: "DISCORD_BOT_TOKEN manquant" })

  try {
    // Parser la couleur hex en entier
    const hex = String(color || "").replace("#", "")
    const colorInt = Number.parseInt(hex, 16) || 0x6366f1

    const embed = {
      color: colorInt,
      timestamp: new Date().toISOString()
    }

    if (hasTitle) embed.title = String(title).trim().slice(0, 256)
    if (hasDesc) embed.description = String(description).trim().slice(0, 4096)

    if (author && String(author).trim()) {
      embed.author = {
        name: String(author).trim().slice(0, 256),
        icon_url: authorIcon && String(authorIcon).startsWith("http") ? String(authorIcon).trim() : undefined
      }
    }

    if (hasFields) {
      embed.fields = fields
        .filter(f => f && typeof f === "object" && String(f.name || "").trim() && String(f.value || "").trim())
        .slice(0, 25)
        .map(f => ({
          name: String(f.name).trim().slice(0, 256),
          value: String(f.value).trim().slice(0, 1024),
          inline: Boolean(f.inline)
        }))
    }

    if (hasImage) embed.image = { url: String(image).trim() }
    if (thumbnail && String(thumbnail).startsWith("http")) embed.thumbnail = { url: String(thumbnail).trim() }
    if (footer && String(footer).trim()) embed.footer = { text: String(footer).trim().slice(0, 2048) }

    await axios.post(
      `https://discord.com/api/channels/${channelId}/messages`,
      { embeds: [embed] },
      { headers: { Authorization: `Bot ${token}` } }
    )

    return res.json({ success: true, channelId })
  } catch (err) {
    console.error("POST /api/guilds/:guildId/embed error:", err?.response?.data || err?.message)
    return res.status(err?.response?.status || 500).json({
      error: err?.response?.data?.message || "Impossible d'envoyer l'embed sur Discord"
    })
  }
})

// ==========================================
// MODULE 5 : MODERATION WARNS WEB
// ==========================================
router.get("/guilds/:guildId/moderation/warns", authenticate, async (req, res) => {
  const { guildId } = req.params

  try {
    const db = await getDb()
    const warns = await db
      .collection("warns")
      .find({
        guildId,
        $or: [{ warn: { $gt: 0 } }, { "history.0": { $exists: true } }, { "raison.0": { $exists: true } }]
      })
      .sort({ warn: -1 })
      .toArray()

    const token = getBotToken()

    const enriched = await Promise.all(
      warns.map(async w => {
        let username = `Utilisateur ${w.userId}`
        let avatarUrl = null

        if (token) {
          try {
            const uRes = await axios.get(`https://discord.com/api/users/${w.userId}`, {
              headers: { Authorization: `Bot ${token}` }
            })
            username = uRes.data.global_name || uRes.data.username
            if (uRes.data.avatar) {
              avatarUrl = `https://cdn.discordapp.com/avatars/${w.userId}/${uRes.data.avatar}.png?size=128`
            }
          } catch {
            // Ignorer
          }
        }

        return {
          id: w._id,
          userId: w.userId,
          username,
          avatarUrl,
          warnCount: w.warn || 0,
          unwarnCount: w.unwarn || 0,
          history: listWarnHistory(w)
        }
      })
    )

    return res.json({ guildId, warns: enriched })
  } catch (err) {
    console.error("GET /api/guilds/:guildId/moderation/warns error:", err)
    return res.status(500).json({ error: "Impossible de charger les avertissements" })
  }
})

// Révoquer un avertissement
router.post("/guilds/:guildId/moderation/warns/:userId/revoke", authenticate, async (req, res) => {
  const { guildId, userId } = req.params

  try {
    const db = await getDb()
    const warnCol = db.collection("warns")

    const updated = await warnCol.findOneAndUpdate(
      { guildId, userId, warn: { $gt: 0 } },
      {
        $inc: { warn: -1, unwarn: 1 },
        $set: { updatedAt: new Date() },
        $push: pushWarnHistory({
          type: "unwarn",
          reason: "Révoqué depuis le panel",
          moderatorId: req.user.id,
          moderatorName: req.user.username
        })
      },
      { returnDocument: "after" }
    )
    if (!updated) {
      return res.status(404).json({ error: "Aucun avertissement actif pour cet utilisateur" })
    }

    return res.json({ success: true, userId, remainingWarns: updated.warn })
  } catch (err) {
    console.error("POST /api/guilds/:guildId/moderation/warns/:userId/revoke error:", err)
    return res.status(500).json({ error: "Impossible de révoquer l'avertissement" })
  }
})

// ==========================================
// MODULE 5.5 : GESTION DES GIVEAWAYS
// ==========================================

// 1. Lister les giveaways d'une guilde
router.get("/guilds/:guildId/giveaways", authenticate, async (req, res) => {
  const { guildId } = req.params
  try {
    const db = await getDb()
    const giveaways = await db
      .collection("Giveaways")
      .find({ guildId })
      .sort({ createdAt: -1 })
      .toArray()

    const formatted = giveaways.map((g) => ({
      id: g._id.toString(),
      prize: g.prize,
      rewardType: g.rewardType || "other",
      rewardAmount: g.rewardAmount || null,
      rewardRoleId: g.rewardRoleId || null,
      channelId: g.channelId,
      messageId: g.messageId,
      endTime: g.endTime,
      winnersCount: g.winnersCount || 1,
      participantsCount: Array.isArray(g.participants) ? g.participants.length : 0,
      participants: g.participants || [],
      winners: g.winners || [],
      hostedBy: g.hostedBy || null,
      isEnded: !!g.isEnded,
      createdAt: g.createdAt,
      updatedAt: g.updatedAt
    }))

    return res.json({ giveaways: formatted })
  } catch (err) {
    console.error("GET /api/guilds/:guildId/giveaways error:", err)
    return res.status(500).json({ error: "Impossible de récupérer les giveaways" })
  }
})

// 2. Créer et lancer un giveaway depuis le panel
router.post("/guilds/:guildId/giveaways", authenticate, requireGuildChannel, async (req, res) => {
  const { guildId } = req.params
  const {
    prize,
    durationMinutes = 60,
    winnersCount = 1,
    channelId,
    rewardType = "other",
    rewardAmount = null,
    rewardRoleId = null
  } = req.body || {}

  if (!channelId) {
    return res.status(400).json({ error: "Le salon Discord (channelId) est requis" })
  }
  if (!prize || !String(prize).trim()) {
    return res.status(400).json({ error: "Le lot à gagner (prize) est requis" })
  }

  if (rewardType === "role" && !isSnowflake(rewardRoleId)) {
    return res.status(400).json({ error: "Rôle à offrir invalide" })
  }
  if (rewardType === "role" && !(await ensureRolesGrantable(req, res, [rewardRoleId]))) return

  const duration = Math.max(1, Number.parseInt(durationMinutes, 10) || 60)
  const winners = Math.max(1, Number.parseInt(winnersCount, 10) || 1)
  const parsedAmount = rewardAmount ? Math.max(1, Number.parseInt(rewardAmount, 10)) : null
  const token = getBotToken()
  if (!token) return res.status(500).json({ error: "DISCORD_BOT_TOKEN manquant" })

  try {
    const giveawayId = new ObjectId()
    const endTime = new Date(Date.now() + duration * 60000)
    const endTimestamp = Math.floor(endTime.getTime() / 1000)

    let rewardDetail = ""
    if (rewardType === "coins" && parsedAmount) {
      rewardDetail = `💰 **Gain automatique :** \`+${parsedAmount} pièces\` (crédité au solde)\n`
    } else if (rewardType === "xp" && parsedAmount) {
      rewardDetail = `⭐ **Gain automatique :** \`+${parsedAmount} XP\` (crédité au niveau)\n`
    } else if (rewardType === "role" && rewardRoleId) {
      rewardDetail = `🎭 **Rôle offert :** <@&${rewardRoleId}> (attribué automatiquement)\n`
    }

    const embed = {
      title: `🎉 GIVEAWAY : ${prize.trim()}`,
      description:
        `Cliquez sur le bouton **Participer** ci-dessous pour tenter votre chance !\n\n` +
        `🎁 **Lot à gagner :** **${prize.trim()}**\n` +
        rewardDetail +
        `🏆 **Nombre de gagnant(s) :** \`${winners}\`\n` +
        `⏰ **Fin du tirage :** <t:${endTimestamp}:R> (<t:${endTimestamp}:f>)\n` +
        `👤 **Organisé par :** Panneau Web (${req.user?.username || "Admin"})\n` +
        `👥 **Participants actuels :** \`0\``,
      color: 0x6366f1,
      footer: { text: `ID du Giveaway : ${giveawayId.toString()}` },
      timestamp: new Date().toISOString()
    }

    const actionRow = {
      type: 1,
      components: [
        {
          type: 2,
          custom_id: `giveaway_join_${giveawayId.toString()}`,
          label: "Participer (0)",
          emoji: { name: "🎉" },
          style: 1 // Primary
        }
      ]
    }

    // Envoi du message avec le bouton interactif sur Discord
    const discordRes = await axios.post(
      `https://discord.com/api/channels/${channelId}/messages`,
      { embeds: [embed], components: [actionRow] },
      { headers: { Authorization: `Bot ${token}` } }
    )

    const messageId = discordRes.data?.id || null

    const db = await getDb()
    const newDoc = {
      _id: giveawayId,
      guildId,
      channelId,
      messageId,
      endTime,
      prize: prize.trim(),
      rewardType: ["coins", "xp", "role", "other"].includes(rewardType) ? rewardType : "other",
      rewardAmount: (rewardType === "coins" || rewardType === "xp") ? parsedAmount : null,
      rewardRoleId: (rewardType === "role") ? rewardRoleId : null,
      winnersCount: winners,
      participants: [],
      winners: [],
      hostedBy: req.user?.id || null,
      isEnded: false,
      createdAt: new Date(),
      updatedAt: new Date()
    }

    await db.collection("Giveaways").insertOne(newDoc)

    return res.status(201).json({
      success: true,
      giveaway: {
        id: giveawayId.toString(),
        ...newDoc
      }
    })
  } catch (err) {
    console.error("POST /api/guilds/:guildId/giveaways error:", err?.response?.data || err?.message)
    return res.status(err?.response?.status || 500).json({
      error: err?.response?.data?.message || "Impossible de créer le giveaway sur Discord"
    })
  }
})

// Helper pour distribuer les récompenses depuis l'API
async function distributeApiRewards(db, token, guildId, giveaway, winners) {
  if (!winners || winners.length === 0) return

  // 1. Monnaie
  if (giveaway.rewardType === "coins" && giveaway.rewardAmount > 0) {
    for (const wid of winners) {
      await db.collection("users").updateOne(
        { guildId, userId: wid },
        { $inc: { balance: Number(giveaway.rewardAmount) } },
        { upsert: true }
      ).catch((err) => console.error("Erreur crédit pièces API:", err))
    }
  }

  // 2. XP
  if (giveaway.rewardType === "xp" && giveaway.rewardAmount > 0) {
    for (const wid of winners) {
      await db.collection("Level").updateOne(
        { guildId, userId: wid },
        { $inc: { xp: Number(giveaway.rewardAmount) } },
        { upsert: true }
      ).catch((err) => console.error("Erreur crédit XP API:", err))
    }
  }

  // 3. Rôle Discord
  if (giveaway.rewardType === "role" && isSnowflake(giveaway.rewardRoleId) && token) {
    for (const wid of winners) {
      await axios.put(
        `https://discord.com/api/guilds/${guildId}/members/${wid}/roles/${giveaway.rewardRoleId}`,
        {},
        { headers: { Authorization: `Bot ${token}` } }
      ).catch((err) => console.error(`Erreur attribution rôle API (${wid}):`, err?.response?.data || err?.message))
    }
  }
}

// Helper pour formater l'annonce
function formatApiAnnouncement(giveaway, winners) {
  if (!winners || winners.length === 0) {
    return `😕 Aucun gagnant pour le giveaway **${giveaway.prize}** (aucun participant).`
  }
  const mentions = winners.map((wid) => `<@${wid}>`).join(", ")

  if (giveaway.rewardType === "coins" && giveaway.rewardAmount > 0) {
    return `🎉 Félicitations ${mentions} ! Vous avez remporté **${giveaway.prize}** !\n💰 **+${giveaway.rewardAmount} pièces** ont été créditées directement sur votre compte d'économie ! 🪙`
  }
  if (giveaway.rewardType === "xp" && giveaway.rewardAmount > 0) {
    return `🎉 Félicitations ${mentions} ! Vous avez remporté **${giveaway.prize}** !\n⭐ **+${giveaway.rewardAmount} points d'XP** ont été ajoutés à votre niveau ! 🆙`
  }
  if (giveaway.rewardType === "role" && giveaway.rewardRoleId) {
    return `🎉 Félicitations ${mentions} ! Vous avez remporté le rôle <@&${giveaway.rewardRoleId}> !\n🎭 Le rôle vous a été automatiquement attribué sur le serveur ! ✔️`
  }
  return `🎉 Félicitations ${mentions} ! Vous avez gagné le giveaway pour **${giveaway.prize}** ! 🎁`
}

// 3. Clôturer un giveaway et tirer les gagnants
router.post("/guilds/:guildId/giveaways/:id/end", authenticate, async (req, res) => {
  const { guildId, id } = req.params
  const token = getBotToken()

  try {
    const db = await getDb()
    let queryId = id
    try {
      queryId = new ObjectId(id)
    } catch {}

    const giveaway = await db.collection("Giveaways").findOne({
      $or: [{ _id: queryId }, { _id: id }],
      guildId
    })

    if (!giveaway) {
      return res.status(404).json({ error: "Giveaway introuvable" })
    }

    if (giveaway.isEnded) {
      return res.status(400).json({ error: "Ce giveaway est déjà terminé" })
    }

    // Tirer au sort les gagnants
    const participants = [...(giveaway.participants || [])]
    const winners = []
    const pool = [...participants]
    const countToPick = Math.min(giveaway.winnersCount || 1, pool.length)

    while (winners.length < countToPick && pool.length > 0) {
      const idx = Math.floor(Math.random() * pool.length)
      winners.push(pool.splice(idx, 1)[0])
    }

    // Mettre à jour en BDD
    // Une seule clôture (minuteur du bot, commande ou panel) peut distribuer les gains
    const { modifiedCount } = await db.collection("Giveaways").updateOne(
      { _id: giveaway._id, isEnded: { $ne: true } },
      {
        $set: {
          isEnded: true,
          winners,
          updatedAt: new Date(),
          ...lockDistribution()
        }
      }
    )
    if (!modifiedCount) {
      return res.status(400).json({ error: "Ce giveaway est déjà terminé" })
    }

    // Distribuer automatiquement les gains
    await distributeApiRewards(db, token, guildId, giveaway, winners)
    await db.collection("Giveaways").updateOne({ _id: giveaway._id }, UNLOCK_DISTRIBUTION)

    // Mettre à jour Discord si bot token présent
    if (token && await isGuildChannel(guildId, giveaway.channelId, token).catch(() => false)) {
      const winnersMentions =
        winners.length > 0
          ? winners.map((wid) => `<@${wid}>`).join(", ")
          : "*Aucun participant éligible*"

      let rewardDetail = ""
      if (giveaway.rewardType === "coins" && giveaway.rewardAmount > 0) {
        rewardDetail = `💰 **Gain automatique :** \`+${giveaway.rewardAmount} pièces\` (crédité au solde)\n`
      } else if (giveaway.rewardType === "xp" && giveaway.rewardAmount > 0) {
        rewardDetail = `⭐ **Gain automatique :** \`+${giveaway.rewardAmount} XP\` (crédité au niveau)\n`
      } else if (giveaway.rewardType === "role" && giveaway.rewardRoleId) {
        rewardDetail = `🎭 **Rôle offert :** <@&${giveaway.rewardRoleId}> (attribué automatiquement)\n`
      }

      const endEmbed = {
        title: `🎉 GIVEAWAY : ${giveaway.prize}`,
        description:
          `Ce giveaway est maintenant **terminé** !\n\n` +
          `🎁 **Lot gagné :** **${giveaway.prize}**\n` +
          rewardDetail +
          `🏆 **Gagnant(s) :** ${winnersMentions}\n` +
          (giveaway.hostedBy ? `👤 **Organisé par :** <@${giveaway.hostedBy}>\n` : "") +
          `👥 **Total participants :** \`${participants.length}\``,
        color: 0x64748b,
        footer: { text: `Giveaway Terminé • ID : ${giveaway._id.toString()}` },
        timestamp: new Date().toISOString()
      }

      const disabledRow = {
        type: 1,
        components: [
          {
            type: 2,
            custom_id: `giveaway_ended_${giveaway._id.toString()}`,
            label: `Terminé (${participants.length} participants)`,
            emoji: { name: "🔒" },
            style: 2, // Secondary
            disabled: true
          }
        ]
      }

      if (giveaway.messageId) {
        await axios.patch(
          `https://discord.com/api/channels/${giveaway.channelId}/messages/${giveaway.messageId}`,
          { embeds: [endEmbed], components: [disabledRow] },
          { headers: { Authorization: `Bot ${token}` } }
        ).catch(() => {})
      }

      // Annonce gagnant(s)
      const announcement = formatApiAnnouncement(giveaway, winners)
      await axios.post(
        `https://discord.com/api/channels/${giveaway.channelId}/messages`,
        { content: announcement },
        { headers: { Authorization: `Bot ${token}` } }
      ).catch(() => {})
    }

    return res.json({ success: true, winners, isEnded: true })
  } catch (err) {
    console.error("POST /api/guilds/:guildId/giveaways/:id/end error:", err)
    return res.status(500).json({ error: "Impossible de terminer le giveaway" })
  }
})

// 4. Reroll (relancer le tirage au sort)
router.post("/guilds/:guildId/giveaways/:id/reroll", authenticate, async (req, res) => {
  const { guildId, id } = req.params
  const token = getBotToken()

  try {
    const db = await getDb()
    let queryId = id
    try {
      queryId = new ObjectId(id)
    } catch {}

    const giveaway = await db.collection("Giveaways").findOne({
      $or: [{ _id: queryId }, { _id: id }],
      guildId
    })

    if (!giveaway) {
      return res.status(404).json({ error: "Giveaway introuvable" })
    }

    const replacedWinners = giveaway.winners ?? []
    const previousWinners = [...new Set([...(giveaway.previousWinners ?? []), ...replacedWinners])]
    const winners = drawWinners(giveaway.participants, giveaway.winnersCount, previousWinners)
    if (winners.length === 0) {
      return res.status(400).json({ error: "Aucun autre participant éligible pour relancer le tirage" })
    }

    // Deux rerolls simultanés (commande et panel) ne doivent payer qu'une fois
    const { modifiedCount } = await db.collection("Giveaways").updateOne(
      { _id: giveaway._id, winners: giveaway.winners ?? null, ...whenNotDistributing() },
      { $set: { winners, previousWinners, isEnded: true, updatedAt: new Date(), ...lockDistribution() } }
    )
    if (!modifiedCount) {
      return res.status(409).json({ error: "Ce tirage vient déjà d'être relancé" })
    }

    if (giveaway.rewardType === "coins" && giveaway.rewardAmount > 0) {
      await db.collection("users").updateMany(
        { guildId, userId: { $in: replacedWinners } },
        reclaimCoinsUpdate(Number(giveaway.rewardAmount))
      )
    }

    // Distribuer les récompenses aux nouveaux gagnants
    await distributeApiRewards(db, token, guildId, giveaway, winners)
    await db.collection("Giveaways").updateOne({ _id: giveaway._id }, UNLOCK_DISTRIBUTION)

    if (token && await isGuildChannel(guildId, giveaway.channelId, token).catch(() => false)) {
      const announcement = formatApiAnnouncement(giveaway, winners)
      await axios.post(
        `https://discord.com/api/channels/${giveaway.channelId}/messages`,
        {
          content: `🔄 **Nouveau tirage (Reroll)** pour le giveaway **${giveaway.prize}** !\n${announcement}`
        },
        { headers: { Authorization: `Bot ${token}` } }
      ).catch(() => {})
    }

    return res.json({ success: true, winners })
  } catch (err) {
    console.error("POST /api/guilds/:guildId/giveaways/:id/reroll error:", err)
    return res.status(500).json({ error: "Impossible de relancer le tirage" })
  }
})

// 5. Supprimer un giveaway
router.delete("/guilds/:guildId/giveaways/:id", authenticate, async (req, res) => {
  const { guildId, id } = req.params
  try {
    const db = await getDb()
    let queryId = id
    try {
      queryId = new ObjectId(id)
    } catch {}

    await db.collection("Giveaways").deleteOne({
      $or: [{ _id: queryId }, { _id: id }],
      guildId
    })

    return res.json({ success: true, id })
  } catch (err) {
    console.error("DELETE /api/guilds/:guildId/giveaways/:id error:", err)
    return res.status(500).json({ error: "Impossible de supprimer le giveaway" })
  }
})

// ==========================================
// MODULE 6 : VERSIONING & DIFFUSION GLOBALE
// ==========================================
router.get("/version", async (_req, res) => {
  let latestGitHub = null
  try {
    const ghRes = await axios.get("https://api.github.com/repos/Scorpion-g/Sparcky/releases/latest", {
      headers: { "User-Agent": "Sparcky-Bot" }
    })
    if (ghRes.data) {
      latestGitHub = {
        tag: ghRes.data.tag_name,
        name: ghRes.data.name,
        url: ghRes.data.html_url,
        publishedAt: ghRes.data.published_at
      }
    }
  } catch {
    // Si aucune release publiée sur GitHub pour l'instant, fallback local
  }

  return res.json({
    version: CURRENT_VERSION,
    githubRepo: GITHUB_REPO,
    githubUrl: getGitHubReleaseUrl(),
    githubRelease: latestGitHub,
    changelog: getChangelog()
  })
})

function cleanChannelName(str = "") {
  return String(str || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
}

function isBlacklistedChannel(name = "") {
  const cl = cleanChannelName(name)
  const blacklisted = [
    "reglement", "regle", "rule", "charte", "loi",
    "bienvenue", "welcome", "arrivee", "depart", "leave",
    "ticket", "log", "mod", "admin", "staff", "sanction", "warn",
    "bot", "cmd", "test", "spam",
    "role", "grade", "autorole", "reaction",
    "faq", "info", "partenaire", "partenariat", "partner",
    "vocal", "voice", "boost", "nitro",
    "media", "photo", "image", "clip", "video", "meme"
  ]
  return blacklisted.some(b => cl.includes(b))
}

function isAnnouncementChannel(name = "") {
  const cl = cleanChannelName(name)
  const preferred = ["annonce", "news", "miseajour", "misesajour", "update"]
  return preferred.some(p => cl.includes(p))
}

function isDiscussionChannel(name = "") {
  const cl = cleanChannelName(name)
  const preferred = ["general", "discussion", "chat", "conversation", "communaute", "blabla", "principal"]
  return preferred.some(p => cl.includes(p))
}

function findBestTextChannel(channels = [], preferredChannelId = null) {
  if (preferredChannelId) {
    const ch = channels.find(c => c.id === preferredChannelId && (c.type === 0 || c.type === 5))
    if (ch) return ch
  }

  // 1. Salons dédiés aux annonces (non blacklistés)
  const annCh = channels.find(c => (c.type === 0 || c.type === 5) && isAnnouncementChannel(c.name) && !isBlacklistedChannel(c.name))
  if (annCh) return annCh

  // 2. Salons de discussion / général (non blacklistés)
  const discCh = channels.find(c => (c.type === 0 || c.type === 5) && isDiscussionChannel(c.name) && !isBlacklistedChannel(c.name))
  if (discCh) return discCh

  // 3. N'importe quel salon textuel non blacklisté
  const anyValid = channels.find(c => (c.type === 0 || c.type === 5) && !isBlacklistedChannel(c.name))
  if (anyValid) return anyValid

  // 4. Dernier recours strict : exclure impérativement les règlements et les logs
  return channels.find(c => (c.type === 0 || c.type === 5) && !cleanChannelName(c.name).includes("regle") && !cleanChannelName(c.name).includes("rule") && !cleanChannelName(c.name).includes("log")) || null
}

router.post("/admin/broadcast-update", authenticate, async (req, res) => {
  if (!isBotOwner(req.user?.id)) {
    return res.status(403).json({ error: "Accès refusé : réservé aux propriétaires du bot." })
  }

  const {
    version = CURRENT_VERSION,
    force = false,
    title: customTitle,
    summary: customSummary,
    highlights: customHighlights,
    demoUrl = "https://sparcky.matteoriviere.fr/demo",
    panelUrl = "https://sparcky.matteoriviere.fr",
    githubUrl: customGithubUrl,
    testGuildId = null,
  } = req.body || {}

  const token = getBotToken()
  if (!token) return res.status(500).json({ error: "DISCORD_BOT_TOKEN manquant" })

  try {
    const db = await getDb()

    // 1. Récupérer toutes les guildes où le bot est connecté
    const botGuildsRes = await axios.get("https://discord.com/api/users/@me/guilds", {
      headers: { Authorization: `Bot ${token}` }
    })
    let guilds = botGuildsRes.data || []

    if (testGuildId) {
      guilds = guilds.filter(g => g.id === testGuildId)
      if (guilds.length === 0) {
        return res.status(404).json({ error: "Le bot n'a pas été trouvé sur le serveur de test sélectionné." })
      }
    }

    const release = getChangelog(version)
    const finalTitle = customTitle || release.title
    const finalSummary = customSummary || release.summary
    const finalGithub = customGithubUrl || release.githubUrl || getGitHubReleaseUrl(release.version)
    const finalHighlights = Array.isArray(customHighlights) && customHighlights.length > 0
      ? customHighlights
      : release.highlights

    const embed = {
      title: `📢 ${finalTitle}`,
      description: `${finalSummary}\n\n**🌐 Panel Web :** [${panelUrl.replace(/^https?:\/\//, '')}](${panelUrl})\n**🎮 Sandbox Démo :** [${demoUrl.replace(/^https?:\/\//, '')}](${demoUrl})\n**📦 GitHub Release :** [Scorpion-g/Sparcky (v${release.version})](${finalGithub})\n\n──────────────────────────────`,
      color: 0x6366f1,
      fields: finalHighlights.map(h => ({
        name: `${h.emoji || "✨"} ${h.title}`,
        value: h.desc,
        inline: h.inline !== undefined ? Boolean(h.inline) : true
      })),
      footer: {
        text: `God_Sparky v${release.version} • GitHub: Scorpion-g/Sparcky`
      },
      timestamp: new Date().toISOString()
    }

    const results = {
      version,
      isTest: Boolean(testGuildId),
      totalGuilds: guilds.length,
      sentCount: 0,
      skippedCount: 0,
      failedCount: 0,
      details: []
    }

    for (const g of guilds) {
      try {
        const guildConfig = await db.collection("guildconfigurations").findOne({ guildId: g.id })

        if (!testGuildId && !force && guildConfig?.lastAnnouncedVersion === version) {
          results.skippedCount++
          results.details.push({ guildId: g.id, guildName: g.name, status: "skipped", reason: `Déjà diffusé (v${version})` })
          continue
        }

        // Récupérer les salons de la guilde
        const chRes = await axios.get(`https://discord.com/api/guilds/${g.id}/channels`, {
          headers: { Authorization: `Bot ${token}` }
        })
        const channels = Array.isArray(chRes.data) ? chRes.data : []

        // Trouver le meilleur salon
        const targetChannel = findBestTextChannel(channels, guildConfig?.announcementChannel)

        if (!targetChannel) {
          results.failedCount++
          results.details.push({ guildId: g.id, guildName: g.name, status: "failed", reason: "Aucun salon textuel valide trouvé" })
          continue
        }

        await axios.post(
          `https://discord.com/api/channels/${targetChannel.id}/messages`,
          { embeds: [embed] },
          { headers: { Authorization: `Bot ${token}` } }
        )

        if (!testGuildId) {
          await db.collection("guildconfigurations").updateOne(
            { guildId: g.id },
            { $set: { lastAnnouncedVersion: version, updatedAt: new Date() } },
            { upsert: true }
          )
        }

        results.sentCount++
        results.details.push({
          guildId: g.id,
          guildName: g.name,
          channelId: targetChannel.id,
          channelName: targetChannel.name,
          status: "sent"
        })
      } catch (gErr) {
        results.failedCount++
        results.details.push({ guildId: g.id, guildName: g.name, status: "failed", reason: gErr?.response?.data?.message || gErr.message })
      }
    }

    return res.json({ success: true, ...results })
  } catch (err) {
    console.error("POST /api/admin/broadcast-update error:", err)
    return res.status(500).json({ error: "Échec de la diffusion globale" })
  }
})

// ==========================================
// MODULE 7 : GITHUB WEBHOOK (AUTO BROADCAST SUR RELEASE)
// ==========================================
router.post("/webhooks/github", verifyGithubSignature, async (req, res) => {
  const event = req.headers["x-github-event"]
  const payload = req.body || {}

  if (event === "ping") {
    return res.json({ msg: "GitHub Webhook connecté avec succès !" })
  }

  if (event === "release" && payload.action === "published") {
    const release = payload.release
    const tagName = release?.tag_name || "v2.0.0"
    const releaseTitle = release?.name || `Mise à jour ${tagName}`
    const releaseBody = release?.body || ""

    console.log(`[GitHub Webhook] Nouvelle release officielle publiée : ${tagName} (${releaseTitle})`)

    const token = getBotToken()
    if (token) {
      try {
        const db = await getDb()
        const botGuildsRes = await axios.get("https://discord.com/api/users/@me/guilds", {
          headers: { Authorization: `Bot ${token}` }
        })
        const guilds = botGuildsRes.data || []

        const embed = {
          title: `📢 ${releaseTitle}`,
          description: `${releaseBody ? releaseBody.slice(0, 500) + "...\n\n" : ""}` +
            `**🌐 Panel Web :** [sparcky.matteoriviere.fr](https://sparcky.matteoriviere.fr)\n` +
            `**📦 GitHub Release :** [Scorpion-g/Sparcky (${tagName})](${release?.html_url || getGitHubReleaseUrl(tagName)})\n\n` +
            `──────────────────────────────`,
          color: 0x6366f1,
          footer: { text: `God_Sparky ${tagName} • Publication GitHub Automatisée` },
          timestamp: new Date().toISOString()
        }

        for (const g of guilds) {
          try {
            const guildConfig = await db.collection("guildconfigurations").findOne({ guildId: g.id })
            if (guildConfig?.lastAnnouncedVersion === tagName) continue

            const chRes = await axios.get(`https://discord.com/api/guilds/${g.id}/channels`, {
              headers: { Authorization: `Bot ${token}` }
            })
            const channels = Array.isArray(chRes.data) ? chRes.data : []
            const targetChannel = findBestTextChannel(channels, guildConfig?.announcementChannel)
            if (!targetChannel) continue

            await axios.post(
              `https://discord.com/api/channels/${targetChannel.id}/messages`,
              { embeds: [embed] },
              { headers: { Authorization: `Bot ${token}` } }
            )

            await db.collection("guildconfigurations").updateOne(
              { guildId: g.id },
              { $set: { lastAnnouncedVersion: tagName, updatedAt: new Date() } },
              { upsert: true }
            )
          } catch (gErr) {
            console.error(`[GitHub Webhook] Échec diffusion sur guilde ${g.id}:`, gErr?.message)
          }
        }
      } catch (e) {
        console.error("[GitHub Webhook] Erreur lors de la diffusion automatique:", e?.message)
      }
    }
  }

  return res.json({ received: true })
})

// ==========================================
// ==========================================
// MODULE 10 : STATISTIQUES & METRIQUES DU SERVEUR
// ==========================================
router.get("/guilds/:guildId/stats", authenticate, async (req, res) => {
  const { guildId } = req.params
  const token = getBotToken()

  try {
    const db = await getDb()

    // 1. Récupération des informations et membres Discord
    let discordCounts = {
      members: 0,
      humans: 0,
      bots: 0,
      presences: 0,
      channels: 0,
      roles: 0,
      textChannels: 0,
      voiceChannels: 0
    }
    const memberMap = new Map()
    let channels = []

    if (token) {
      try {
        const [guildRes, chRes, membersRes] = await Promise.all([
          axios.get(`https://discord.com/api/v10/guilds/${guildId}?with_counts=true`, {
            headers: { Authorization: `Bot ${token}` }
          }).catch(() => null),
          axios.get(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
            headers: { Authorization: `Bot ${token}` }
          }).catch(() => null),
          axios.get(`https://discord.com/api/v10/guilds/${guildId}/members?limit=1000`, {
            headers: { Authorization: `Bot ${token}` }
          }).catch(() => null)
        ])

        channels = Array.isArray(chRes?.data) ? chRes.data : []
        const textCount = channels.filter(c => c.type === 0 || c.type === 5).length
        const voiceCount = channels.filter(c => c.type === 2).length

        const membersList = Array.isArray(membersRes?.data) ? membersRes.data : []
        let humanCount = 0
        let botCount = 0

        for (const m of membersList) {
          if (m.user) {
            const isBot = Boolean(m.user.bot)
            if (isBot) botCount++
            else humanCount++

            memberMap.set(m.user.id, {
              username: m.nick || m.user.global_name || m.user.username,
              avatar: m.user.avatar ? `https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png` : null,
              bot: isBot
            })
          }
        }

        const totalMembers = guildRes?.data?.approximate_member_count || membersList.length || 0
        if (humanCount === 0 && botCount === 0 && totalMembers > 0) {
          humanCount = totalMembers
        }

        discordCounts = {
          members: totalMembers,
          humans: humanCount,
          bots: botCount,
          presences: guildRes?.data?.approximate_presence_count || 0,
          channels: channels.length,
          roles: Array.isArray(guildRes?.data?.roles) ? guildRes.data.roles.length : 0,
          textChannels: textCount,
          voiceChannels: voiceCount
        }
      } catch (dErr) {
        console.warn("Impossible de récupérer les counts Discord pour les stats:", dErr?.message)
      }
    }

    // 2. Économie
    const ecoUsers = await db.collection("users").find({ guildId }).toArray()
    const totalBalance = ecoUsers.reduce((sum, u) => sum + (Number(u.balance) || 0), 0)
    const avgBalance = ecoUsers.length ? Math.round(totalBalance / ecoUsers.length) : 0
    const rawTopRich = ecoUsers
      .sort((a, b) => (b.balance || 0) - (a.balance || 0))
      .slice(0, 5)

    const topRich = await Promise.all(
      rawTopRich.map(async u => {
        let mem = memberMap.get(u.userId)
        if (!mem || !mem.username || mem.username === u.userId) {
          mem = await resolveDiscordUser(u.userId, token)
          memberMap.set(u.userId, mem)
        }
        return {
          userId: u.userId,
          username: mem?.username || `Membre (${u.userId.slice(-4)})`,
          avatar: mem?.avatar || null,
          balance: u.balance || 0
        }
      })
    )

    // 3. Niveaux & XP (collection Level ou levels)
    let levels = await db.collection("Level").find({ guildId }).toArray()
    if (!levels || levels.length === 0) {
      levels = await db.collection("levels").find({ guildId }).toArray()
    }
    const totalXp = levels.reduce((sum, l) => sum + (Number(l.xp) || 0), 0)
    const rawTopLevels = levels
      .sort((a, b) => (b.level || 0) - (a.level || 0) || (b.xp || 0) - (a.xp || 0))
      .slice(0, 5)

    const topLevels = await Promise.all(
      rawTopLevels.map(async l => {
        let mem = memberMap.get(l.userId)
        if (!mem || !mem.username || mem.username === l.userId) {
          mem = await resolveDiscordUser(l.userId, token)
          memberMap.set(l.userId, mem)
        }
        return {
          userId: l.userId,
          username: mem?.username || `Membre (${l.userId.slice(-4)})`,
          avatar: mem?.avatar || null,
          level: l.level || 0,
          xp: l.xp || 0
        }
      })
    )

    // 4. Modération & Warns réels
    const warnsDocs = await db.collection("warns").find({ guildId }).toArray()
    const totalWarns = warnsDocs.reduce((sum, w) => sum + Math.max(0, Number(w.warn) || 0), 0)
    const warnedUsersCount = warnsDocs.filter(w => (Number(w.warn) || 0) > 0).length

    // 5. Tickets ouverts réels
    let totalTickets = 0
    const ticketSettings = await db.collection("ticketsettings").findOne({ guildId })
    if (ticketSettings?.ticketCategoryId && Array.isArray(channels)) {
      totalTickets = channels.filter(c => c.parent_id === ticketSettings.ticketCategoryId && c.name?.startsWith("ticket-")).length
    }

    // 6. Giveaways (collection Giveaways ou giveaways)
    let totalGiveaways = await db.collection("Giveaways").countDocuments({ guildId })
    if (totalGiveaways === 0) {
      totalGiveaways = await db.collection("giveaways").countDocuments({ guildId })
    }

    // 7. Graphique d'activité sur les 7 derniers jours (données réelles enregistrées)
    const now = new Date()
    const past7Days = []
    const dateKeys = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now)
      d.setDate(d.getDate() - i)
      const dateStr = d.toISOString().split("T")[0]
      const dayStr = d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" })
      dateKeys.push(dateStr)
      past7Days.push({ date: dateStr, day: dayStr })
    }

    // Charger les métriques réelles stockées dans dailystats
    const dbDailyStats = await db.collection("dailystats").find({
      guildId,
      date: { $in: dateKeys }
    }).toArray()
    const statsByDate = new Map(dbDailyStats.map(s => [s.date, s]))

    const dailyActivity = past7Days.map(({ date, day }) => {
      const stat = statsByDate.get(date)
      return {
        day,
        date,
        messages: stat?.messages || 0,
        joins: stat?.joins || 0
      }
    })

    const hasRecordedActivity = dailyActivity.some(d => d.messages > 0 || d.joins > 0)

    return res.json({
      guildId,
      discord: discordCounts,
      economy: {
        totalAccounts: ecoUsers.length,
        totalCirculation: totalBalance,
        avgBalance,
        topRich
      },
      leveling: {
        totalRanked: levels.length,
        totalXp,
        topLevels
      },
      moderation: {
        totalWarns,
        warnedUsersCount
      },
      tickets: {
        totalTickets
      },
      giveaways: {
        totalGiveaways
      },
      activityChart: dailyActivity,
      hasRecordedActivity
    })
  } catch (err) {
    console.error("GET /api/guilds/:guildId/stats error:", err)
    return res.status(500).json({ error: "Impossible de calculer les statistiques" })
  }
})

// ==========================================
// MODULE 11 : REACTION ROLES (SELF-ROLES)
// ==========================================
router.post("/guilds/:guildId/reaction-roles/send", authenticate, requireGuildChannel, async (req, res) => {
  const { guildId } = req.params
  const {
    id,
    channelId,
    title = "🎭 Rôles par Réaction",
    description = "Cliquez sur les boutons ci-dessous pour obtenir ou retirer vos rôles.",
    color = "#6366F1",
    displayType = "buttons",
    roles = []
  } = req.body || {}

  if (!channelId) {
    return res.status(400).json({ error: "Salon Discord (channelId) requis" })
  }

  if (!Array.isArray(roles) || roles.length === 0) {
    return res.status(400).json({ error: "Au moins un rôle est requis pour ce panneau" })
  }
  const validRoles = roles.slice(0, 25).filter(r => r && r.roleId)
  if (!(await ensureRolesGrantable(req, res, validRoles.map(r => r.roleId)))) return

  const token = getBotToken()
  if (!token) return res.status(500).json({ error: "DISCORD_BOT_TOKEN manquant" })

  try {
    const hex = color.replace("#", "")
    const colorInt = Number.parseInt(hex, 16) || 0x6366f1

    const STYLE_MAP = {
      PRIMARY: 1,
      SECONDARY: 2,
      SUCCESS: 3,
      DANGER: 4
    }

    const panelId = id || `rr_${Date.now()}`
    const components = []

    if (displayType === "dropdown") {
      components.push({
        type: 1, // ActionRow
        components: [
          {
            type: 3, // String Select Menu
            custom_id: `role_select_${panelId}`,
            placeholder: "Sélectionnez vos rôles...",
            min_values: 0,
            max_values: validRoles.length,
            options: validRoles.map(r => {
              const opt = {
                label: (r.label || "Rôle").slice(0, 100),
                value: r.roleId
              }
              if (r.emoji && String(r.emoji).trim()) {
                opt.emoji = { name: String(r.emoji).trim() }
              }
              return opt
            })
          }
        ]
      })
    } else {
      // Regrouper les rôles par 5 boutons max par ActionRow
      for (let i = 0; i < validRoles.length; i += 5) {
        const slice = validRoles.slice(i, i + 5)
        components.push({
          type: 1, // ActionRow
          components: slice.map(r => {
            const btn = {
              type: 2, // Button
              style: STYLE_MAP[r.style] || 1,
              custom_id: `role_react_${r.roleId}`,
              label: (r.label || "Rôle").slice(0, 80)
            }
            if (r.emoji && String(r.emoji).trim()) {
              btn.emoji = { name: String(r.emoji).trim() }
            }
            return btn
          })
        })
      }
    }

    const embed = {
      title,
      description,
      color: colorInt,
      footer: { text: "God_Sparky • Choix des rôles" },
      timestamp: new Date().toISOString()
    }

    // Envoi du message sur Discord
    const discordRes = await axios.post(
      `https://discord.com/api/v10/channels/${channelId}/messages`,
      { embeds: [embed], components },
      { headers: { Authorization: `Bot ${token}` } }
    )

    const panelObj = {
      id: panelId,
      channelId,
      messageId: discordRes.data?.id || null,
      title,
      description,
      color,
      displayType: displayType === "dropdown" ? "dropdown" : "buttons",
      roles: validRoles,
      createdAt: new Date()
    }

    // Mise à jour de la liste des reactionRoles dans guildconfigurations
    const db = await getDb()
    const cfg = await db.collection("guildconfigurations").findOne({ guildId })
    let currentPanels = Array.isArray(cfg?.reactionRoles) ? [...cfg.reactionRoles] : []

    const existingIdx = currentPanels.findIndex(p => p.id === panelId)
    if (existingIdx >= 0) {
      currentPanels[existingIdx] = panelObj
    } else {
      currentPanels.push(panelObj)
    }

    await db.collection("guildconfigurations").updateOne(
      { guildId },
      { $set: { reactionRoles: currentPanels, updatedAt: new Date() } },
      { upsert: true }
    )

    return res.json({ success: true, panel: panelObj })
  } catch (err) {
    console.error("POST /api/guilds/:guildId/reaction-roles/send error:", err?.response?.data || err?.message)
    return res.status(err?.response?.status || 500).json({
      error: err?.response?.data?.message || "Impossible d'envoyer le panneau de rôles sur Discord"
    })
  }
})

router.delete("/guilds/:guildId/reaction-roles/:id", authenticate, async (req, res) => {
  const { guildId, id } = req.params
  const token = getBotToken()

  try {
    const db = await getDb()
    const cfg = await db.collection("guildconfigurations").findOne({ guildId })
    const currentPanels = Array.isArray(cfg?.reactionRoles) ? cfg.reactionRoles : []
    const target = currentPanels.find(p => p.id === id)

    if (!target) {
      return res.status(404).json({ error: "Panneau de rôles introuvable" })
    }

    // Tenter de supprimer le message sur Discord si token et salon disponibles
    if (token && isSnowflake(target.messageId) && await isGuildChannel(guildId, target.channelId, token).catch(() => false)) {
      try {
        await axios.delete(`https://discord.com/api/v10/channels/${target.channelId}/messages/${target.messageId}`, {
          headers: { Authorization: `Bot ${token}` }
        })
      } catch {
        // Ignorer si le message n'existe déjà plus
      }
    }

    const updatedPanels = currentPanels.filter(p => p.id !== id)
    await db.collection("guildconfigurations").updateOne(
      { guildId },
      { $set: { reactionRoles: updatedPanels, updatedAt: new Date() } }
    )

    return res.json({ success: true, id })
  } catch (err) {
    console.error("DELETE /api/guilds/:guildId/reaction-roles/:id error:", err)
    return res.status(500).json({ error: "Erreur lors de la suppression du panneau de rôles" })
  }
})

// ==========================================
// MODULE 4 : INTÉGRATIONS RÉSEAUX SOCIAUX (YouTube & Twitch)
// ==========================================

async function resolveYouTubeChannel(input) {
  if (!input || typeof input !== "string") return null
  const trimmed = input.trim()

  if (/^UC[a-zA-Z0-9_-]{22}$/.test(trimmed)) {
    try {
      const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${trimmed}`)
      if (feedRes.ok) {
        const xml = await feedRes.text()
        const titleMatch = xml.match(/<title>([^<]+)<\/title>/)
        return {
          channelId: trimmed,
          channelTitle: titleMatch ? titleMatch[1] : trimmed,
          channelHandle: trimmed
        }
      }
    } catch {}
  }

  let handle = trimmed
  if (handle.includes("youtube.com/")) {
    const parts = handle.split("youtube.com/")
    handle = parts[1]?.split(/[?/#]/)[0] || handle
  }
  if (!handle.startsWith("@") && !handle.startsWith("channel/")) {
    handle = `@${handle}`
  }

  try {
    const res = await fetch(`https://www.youtube.com/${handle}`, {
      headers: { "User-Agent": "Mozilla/5.0" }
    })
    if (!res.ok) return null
    const html = await res.text()

    const rssMatch = html.match(/feeds\/videos\.xml\?channel_id=([^"]+)/)
    const channelId = rssMatch ? rssMatch[1] : null
    if (!channelId) return null

    const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`)
    let channelTitle = handle
    if (feedRes.ok) {
      const xml = await feedRes.text()
      const titleMatch = xml.match(/<title>([^<]+)<\/title>/)
      if (titleMatch) channelTitle = titleMatch[1]
    }

    return { channelId, channelTitle, channelHandle: handle }
  } catch {
    return null
  }
}

async function verifyTwitchStreamer(streamerLogin) {
  try {
    const login = streamerLogin.toLowerCase().trim()
    const query = `query { user(login: "${login}") { id displayName } }`
    const res = await fetch("https://gql.twitch.tv/gql", {
      method: "POST",
      headers: { "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko", "Content-Type": "application/json" },
      body: JSON.stringify({ query })
    })
    if (!res.ok) return null
    const json = await res.json()
    const user = json?.data?.user
    if (!user) return null
    return { streamerLogin: login, streamerName: user.displayName || login }
  } catch {
    return null
  }
}

// Ajouter / Configurer une alerte YouTube
router.post("/guilds/:guildId/integrations/youtube", authenticate, async (req, res) => {
  const { guildId } = req.params
  const { channelInput, discordChannelId, roleId = null, customMessage = null } = req.body || {}

  if (!channelInput || !discordChannelId) {
    return res.status(400).json({ error: "Lien/Nom de la chaîne YouTube et Salon Discord requis." })
  }

  try {
    const resolved = await resolveYouTubeChannel(channelInput)
    if (!resolved) {
      return res.status(404).json({ error: "Impossible de trouver cette chaîne YouTube. Vérifiez le lien ou le @handle." })
    }

    // Récupérer la dernière vidéo actuelle pour initialiser le lastVideoId
    let initialLastVideoId = null
    try {
      const feedRes = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${resolved.channelId}`)
      if (feedRes.ok) {
        const xml = await feedRes.text()
        const firstEntry = xml.split("<entry>")[1]
        initialLastVideoId = firstEntry?.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] || null
      }
    } catch {}

    const alertId = `yt_${Date.now()}`
    const alertObj = {
      id: alertId,
      channelId: resolved.channelId,
      channelTitle: resolved.channelTitle,
      channelHandle: resolved.channelHandle,
      discordChannelId,
      roleId: roleId || null,
      customMessage: customMessage || "🎬 **Nouvelle vidéo de {author} !**\n\n📌 **{title}**\n👉 {url}",
      lastVideoId: initialLastVideoId,
      enabled: true,
      createdAt: new Date()
    }

    const db = await getDb()
    const cfg = await db.collection("guildconfigurations").findOne({ guildId })
    const currentYt = Array.isArray(cfg?.integrations?.youtube) ? [...cfg.integrations.youtube] : []

    // Remplacer si même channelId existe déjà ou ajouter
    const existingIdx = currentYt.findIndex(y => y.channelId === resolved.channelId)
    if (existingIdx >= 0) {
      currentYt[existingIdx] = alertObj
    } else {
      currentYt.push(alertObj)
    }

    await db.collection("guildconfigurations").updateOne(
      { guildId },
      { $set: { "integrations.youtube": currentYt, updatedAt: new Date() } },
      { upsert: true }
    )

    return res.json({ success: true, alert: alertObj })
  } catch (err) {
    console.error("POST integrations/youtube error:", err)
    return res.status(500).json({ error: "Erreur lors de la configuration de l'alerte YouTube." })
  }
})

// Supprimer une alerte YouTube
router.delete("/guilds/:guildId/integrations/youtube/:alertId", authenticate, async (req, res) => {
  const { guildId, alertId } = req.params

  try {
    const db = await getDb()
    const cfg = await db.collection("guildconfigurations").findOne({ guildId })
    const currentYt = Array.isArray(cfg?.integrations?.youtube) ? cfg.integrations.youtube : []
    const updatedYt = currentYt.filter(a => a.id !== alertId)

    await db.collection("guildconfigurations").updateOne(
      { guildId },
      { $set: { "integrations.youtube": updatedYt, updatedAt: new Date() } }
    )

    return res.json({ success: true, alertId })
  } catch (err) {
    console.error("DELETE integrations/youtube error:", err)
    return res.status(500).json({ error: "Erreur lors de la suppression de l'alerte YouTube." })
  }
})

// Ajouter / Configurer une alerte Twitch
router.post("/guilds/:guildId/integrations/twitch", authenticate, async (req, res) => {
  const { guildId } = req.params
  const { streamerLogin, discordChannelId, roleId = null, customMessage = null } = req.body || {}

  if (!streamerLogin || !discordChannelId) {
    return res.status(400).json({ error: "Nom de chaîne Twitch et Salon Discord requis." })
  }

  try {
    const verified = await verifyTwitchStreamer(streamerLogin)
    if (!verified) {
      return res.status(404).json({ error: "Chaîne Twitch introuvable. Vérifiez l'identifiant du streamer." })
    }

    const alertId = `tw_${Date.now()}`
    const alertObj = {
      id: alertId,
      streamerLogin: verified.streamerLogin,
      streamerName: verified.streamerName,
      discordChannelId,
      roleId: roleId || null,
      customMessage: customMessage || "🔴 **{streamer} est en direct sur Twitch !**\n\n🎮 Jeu : **{game}**\n📌 **{title}**\n👉 {url}",
      isLive: false,
      lastStreamId: null,
      enabled: true,
      createdAt: new Date()
    }

    const db = await getDb()
    const cfg = await db.collection("guildconfigurations").findOne({ guildId })
    const currentTw = Array.isArray(cfg?.integrations?.twitch) ? [...cfg.integrations.twitch] : []

    const existingIdx = currentTw.findIndex(t => t.streamerLogin === verified.streamerLogin)
    if (existingIdx >= 0) {
      currentTw[existingIdx] = alertObj
    } else {
      currentTw.push(alertObj)
    }

    await db.collection("guildconfigurations").updateOne(
      { guildId },
      { $set: { "integrations.twitch": currentTw, updatedAt: new Date() } },
      { upsert: true }
    )

    return res.json({ success: true, alert: alertObj })
  } catch (err) {
    console.error("POST integrations/twitch error:", err)
    return res.status(500).json({ error: "Erreur lors de la configuration de l'alerte Twitch." })
  }
})

// Supprimer une alerte Twitch
router.delete("/guilds/:guildId/integrations/twitch/:alertId", authenticate, async (req, res) => {
  const { guildId, alertId } = req.params

  try {
    const db = await getDb()
    const cfg = await db.collection("guildconfigurations").findOne({ guildId })
    const currentTw = Array.isArray(cfg?.integrations?.twitch) ? cfg.integrations.twitch : []
    const updatedTw = currentTw.filter(a => a.id !== alertId)

    await db.collection("guildconfigurations").updateOne(
      { guildId },
      { $set: { "integrations.twitch": updatedTw, updatedAt: new Date() } }
    )

    return res.json({ success: true, alertId })
  } catch (err) {
    console.error("DELETE integrations/twitch error:", err)
    return res.status(500).json({ error: "Erreur lors de la suppression de l'alerte Twitch." })
  }
})

// ==========================================
// MODULE 5 : FORMULAIRES & CANDIDATURES (Form Builder)
// ==========================================

// Créer et envoyer un formulaire sur Discord
router.post("/guilds/:guildId/forms/send", authenticate, requireGuildChannel, async (req, res) => {
  const { guildId } = req.params
  const {
    id,
    title = "Formulaire de Candidature",
    description = "Cliquez sur le bouton ci-dessous pour remplir le formulaire !",
    buttonLabel = "Postuler",
    buttonEmoji = "📋",
    buttonStyle = "PRIMARY",
    channelId,
    targetChannelId,
    roleToGiveOnAccept = null,
    createTicket = false,
    ticketCategoryId = null,
    fields = []
  } = req.body || {}

  if (!channelId || !targetChannelId) {
    return res.status(400).json({ error: "Salon d'envoi et Salon de réception Staff requis." })
  }

  if (!Array.isArray(fields) || fields.length === 0) {
    return res.status(400).json({ error: "Au moins une question est requise pour le formulaire." })
  }
  if (roleToGiveOnAccept && !(await ensureRolesGrantable(req, res, [roleToGiveOnAccept]))) return

  const token = getBotToken()
  if (!token) return res.status(500).json({ error: "DISCORD_BOT_TOKEN manquant." })

  try {
    const formId = id || `form_${Date.now()}`

    const STYLE_MAP = {
      PRIMARY: 1,
      SECONDARY: 2,
      SUCCESS: 3,
      DANGER: 4
    }

    const embed = {
      title,
      description: `${description}\n\n*Cliquez sur le bouton ci-dessous pour soumettre votre candidature !*`,
      color: 0x6366F1,
      footer: { text: "Sparcky • Formulaires & Recrutements" },
      timestamp: new Date().toISOString()
    }

    const btn = {
      type: 2, // Button
      style: STYLE_MAP[buttonStyle] || 1,
      custom_id: `form_open_${formId}`,
      label: (buttonLabel || "Postuler").slice(0, 80)
    }
    if (buttonEmoji && String(buttonEmoji).trim()) {
      btn.emoji = { name: String(buttonEmoji).trim() }
    }

    const components = [
      {
        type: 1, // ActionRow
        components: [btn]
      }
    ]

    // Envoi du message sur Discord
    const discordRes = await axios.post(
      `https://discord.com/api/v10/channels/${channelId}/messages`,
      { embeds: [embed], components },
      { headers: { Authorization: `Bot ${token}` } }
    )

    const formObj = {
      id: formId,
      title,
      description,
      buttonLabel,
      buttonEmoji,
      buttonStyle,
      channelId,
      targetChannelId,
      roleToGiveOnAccept: roleToGiveOnAccept || null,
      createTicket: Boolean(createTicket),
      ticketCategoryId: ticketCategoryId || null,
      messageId: discordRes.data?.id || null,
      fields: fields.slice(0, 5).map((f, idx) => ({
        id: f.id || `field_${idx + 1}`,
        label: (f.label || `Question ${idx + 1}`).slice(0, 45),
        placeholder: (f.placeholder || "").slice(0, 100),
        style: f.style === "paragraph" ? "paragraph" : "short",
        required: f.required !== false
      })),
      createdAt: new Date()
    }

    const db = await getDb()
    const cfg = await db.collection("guildconfigurations").findOne({ guildId })
    let currentForms = Array.isArray(cfg?.forms) ? [...cfg.forms] : []

    const existingIdx = currentForms.findIndex(f => f.id === formId)
    if (existingIdx >= 0) {
      currentForms[existingIdx] = formObj
    } else {
      currentForms.push(formObj)
    }

    await db.collection("guildconfigurations").updateOne(
      { guildId },
      { $set: { forms: currentForms, updatedAt: new Date() } },
      { upsert: true }
    )

    return res.json({ success: true, form: formObj })
  } catch (err) {
    console.error("POST forms/send error:", err?.response?.data || err?.message)
    return res.status(err?.response?.status || 500).json({
      error: err?.response?.data?.message || "Impossible de publier le formulaire sur Discord."
    })
  }
})

// Supprimer un formulaire
router.delete("/guilds/:guildId/forms/:formId", authenticate, async (req, res) => {
  const { guildId, formId } = req.params
  const token = getBotToken()

  try {
    const db = await getDb()
    const cfg = await db.collection("guildconfigurations").findOne({ guildId })
    const currentForms = Array.isArray(cfg?.forms) ? cfg.forms : []
    const target = currentForms.find(f => f.id === formId)

    if (!target) {
      return res.status(404).json({ error: "Formulaire introuvable." })
    }

    if (token && isSnowflake(target.messageId) && await isGuildChannel(guildId, target.channelId, token).catch(() => false)) {
      try {
        await axios.delete(`https://discord.com/api/v10/channels/${target.channelId}/messages/${target.messageId}`, {
          headers: { Authorization: `Bot ${token}` }
        })
      } catch {}
    }

    const updatedForms = currentForms.filter(f => f.id !== formId)
    await db.collection("guildconfigurations").updateOne(
      { guildId },
      { $set: { forms: updatedForms, updatedAt: new Date() } }
    )

    return res.json({ success: true, formId })
  } catch (err) {
    console.error("DELETE forms/:formId error:", err)
    return res.status(500).json({ error: "Erreur lors de la suppression du formulaire." })
  }
})

// Récupérer les soumissions d'un formulaire
router.get("/guilds/:guildId/forms/:formId/submissions", authenticate, async (req, res) => {
  const { guildId, formId } = req.params
  try {
    const db = await getDb()
    const submissions = await db
      .collection("formsubmissions")
      .find({ guildId, formId })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray()

    return res.json({ guildId, formId, submissions })
  } catch (err) {
    console.error("GET form submissions error:", err)
    return res.status(500).json({ error: "Impossible de récupérer les candidatures." })
  }
})

// Pool de questions par défaut (Minecraft & Gaming)
const DEFAULT_TRIVIA_QUESTIONS = [
  { question: "Quel minerai se génère uniquement dans le Nether et permet d'améliorer les armures en diamant ?", answers: ["netherite", "débris antique", "debris antique", "lingot de netherite"], hint: "Commence par N..." },
  { question: "Combien de lingots de fer faut-il au total pour fabriquer une enclume complète dans Minecraft ?", answers: ["31", "31 lingots", "31 fers"], hint: "3 blocs de fer (9x3) + 4 lingots..." },
  { question: "Quelle est la nourriture préférée des renards dans Minecraft ?", answers: ["baies sucrées", "baies sucrees", "baie sucrée", "baie sucree", "baies", "baie"], hint: "Un petit fruit rouge qui pique..." },
  { question: "Quel objet unique obtient-on en tuant l'Ender Dragon dans l'End ?", answers: ["oeuf de dragon", "œuf de dragon", "oeuf d'ender dragon", "l'oeuf de dragon"], hint: "Il se téléporte quand on clique dessus..." },
  { question: "Comment s'appelle le mob hostile tourbillonnant apparu dans les Chambres des épreuves (Minecraft 1.21) ?", answers: ["breeze", "le breeze"], hint: "Le cousin venteux du Blaze..." },
  { question: "Combien de cœurs possède un Wither dans Minecraft en difficulté normale ?", answers: ["150", "150 coeurs", "150 cœurs", "150 coeur", "150 cœur", "300", "300 pv", "300 hp", "300 points de vie"], hint: "Le double de l'Ender Dragon..." },
  { question: "Quel est le nom du minerai vert servant de monnaie d'échange avec les villageois ?", answers: ["émeraude", "emeraude", "emerald", "les émeraudes"], hint: "💎 Vert..." },
  { question: "Comment s'appelle le personnage principal vêtu de vert dans la saga The Legend of Zelda ?", answers: ["link", "le héros du temps"], hint: "Ce n'est pas Zelda !" },
  { question: "Dans quel jeu vidéo démarre-t-on la partie en sautant du Battle Bus ?", answers: ["fortnite", "fortnite battle royale"], hint: "Top 1..." },
  { question: "En quelle année est sortie la toute première version publique Alpha de Minecraft ?", answers: ["2009"], hint: "Créé par Notch en mai..." },
  { question: "Quel est le nom du studio créateur originel de Minecraft ?", answers: ["mojang", "mojang studios", "mojang ab"], hint: "Un studio suédois..." },
  { question: "Quel animal sert de fidèle monture à Mario dans les jeux de plateforme Nintendo ?", answers: ["yoshi"], hint: "Un petit dinosaure vert à langue gluante..." },
  { question: "Combien de morceaux de bambou faut-il pour confectionner 2 bâtons dans Minecraft ?", answers: ["2", "2 bambous"], hint: "Un simple alignement vertical..." },
  { question: "Quel animal peut-on apprivoiser avec un os dans Minecraft ?", answers: ["loup", "chien", "le loup", "le chien"], hint: "Il aboie et attaque les squelettes..." },
  { question: "Quel est le nom du célèbre plombier vêtu de rouge de Nintendo ?", answers: ["mario", "super mario"], hint: "Mamma mia !" }
]

// Obtenir la liste des questions par défaut
router.get("/guilds/:guildId/trivia/default-questions", authenticate, async (_req, res) => {
  return res.json({ questions: DEFAULT_TRIVIA_QUESTIONS })
})

// Déclencher manuellement une question du jour
router.post("/guilds/:guildId/trivia/trigger", authenticate, async (req, res) => {
  const { guildId } = req.params
  const token = getBotToken()
  if (!token) return res.status(500).json({ error: "DISCORD_BOT_TOKEN manquant" })

  try {
    const config = await getGuildConfig(guildId)
    const triviaCfg = config?.trivia || {}

    const channelId = triviaCfg.channelId
    if (!channelId) {
      return res.status(400).json({ error: "Aucun salon cible n'a été configuré pour la Question du Jour. Définissez-en un dans les paramètres." })
    }

    if (!(await isGuildChannel(guildId, channelId, token))) {
      return res.status(400).json({ error: "Le salon configuré n'appartient pas à ce serveur." })
    }

    // Sélection de la question
    let pool = [...DEFAULT_TRIVIA_QUESTIONS]
    const customList = Array.isArray(triviaCfg.customQuestions) ? triviaCfg.customQuestions : []

    if (triviaCfg.mode === "custom" && customList.length > 0) {
      pool = customList
    } else if (triviaCfg.mode === "both" && customList.length > 0) {
      pool = [...DEFAULT_TRIVIA_QUESTIONS, ...customList]
    }

    const picked = pool[Math.floor(Math.random() * pool.length)]
    const reward = triviaCfg.rewardAmount || 25

    const embed = {
      title: "🧠 Question du Jour • Trivia Sparcky",
      description: `**${picked.question}**\n\n💡 **Indice :** *${picked.hint || "Aucun indice"}*\n🎁 **Récompense :** \`+${reward} 💎\`\n\n*Écrivez directement votre réponse dans ce salon ! Le premier qui trouve remporte le pactole.*`,
      color: 0xF59E0B,
      footer: { text: "Sparcky • Question du Jour Interactive" },
      timestamp: new Date().toISOString()
    }

    const response = await axios.post(
      `https://discord.com/api/v10/channels/${channelId}/messages`,
      { embeds: [embed] },
      {
        headers: {
          Authorization: `Bot ${token}`,
          "Content-Type": "application/json"
        }
      }
    )

    const db = await getDb()
    const todayStr = new Date().toISOString().slice(0, 10)

    await db.collection("guildconfigurations").updateOne(
      { guildId },
      {
        $set: {
          "trivia.lastQuestionDate": todayStr,
          activeTrivia: {
            question: picked.question,
            answers: Array.isArray(picked.answers) ? picked.answers : [picked.answers],
            reward,
            channelId,
            messageId: response.data?.id,
            startedAt: Date.now()
          }
        }
      }
    )

    return res.json({ success: true, question: picked.question, channelId, messageId: response.data?.id })
  } catch (err) {
    console.error("POST trivia/trigger error:", err?.response?.data || err?.message)
    const apiMsg = err?.response?.data?.message || err?.message
    return res.status(500).json({ error: `Impossible de publier la question : ${apiMsg}` })
  }
})

export default router
