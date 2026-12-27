import express from "express"
import { promisify } from "node:util"
import { gunzip as gunzipCallback } from "node:zlib"
import { ObjectId } from "mongodb"
import { authenticate } from "../middlewares/auth.js"
import { getDb } from "../lib/mongo.js"

const gunzip = promisify(gunzipCallback)
const router = express.Router()

const COLLECTION = "tickettranscripts"
const MAX_LISTED = 200

// Liste des tickets fermés, sans leur contenu
router.get("/guilds/:guildId/tickets/transcripts", authenticate, async (req, res) => {
  try {
    const db = await getDb()
    const docs = await db
      .collection(COLLECTION)
      .find({ guildId: req.params.guildId }, { projection: { content: 0 } })
      .sort({ closedAt: -1 })
      .limit(MAX_LISTED)
      .toArray()
    const transcripts = docs.map(({ _id, channelName, openedBy, closedBy, closedAt, expiresAt }) => ({
      id: _id.toString(), channelName, openedBy, closedBy, closedAt, expiresAt
    }))
    return res.json({ transcripts })
  } catch (err) {
    console.error("GET tickets/transcripts error:", err?.message)
    return res.status(500).json({ error: "Impossible de charger les transcriptions" })
  }
})

// Renvoyé en JSON et non en HTML : le contenu vient des membres et ne doit jamais
// s'exécuter sur le domaine du panel
router.get("/guilds/:guildId/tickets/transcripts/:transcriptId", authenticate, async (req, res) => {
  const { guildId, transcriptId } = req.params
  if (!ObjectId.isValid(transcriptId)) return res.status(404).json({ error: "Transcription introuvable" })

  try {
    const db = await getDb()
    const doc = await db.collection(COLLECTION).findOne({ _id: new ObjectId(transcriptId), guildId })
    if (!doc) return res.status(404).json({ error: "Transcription introuvable" })
    const html = await gunzip(doc.content.value())
    return res.json({ html: html.toString("utf8") })
  } catch (err) {
    console.error("GET tickets/transcripts/:id error:", err?.message)
    return res.status(500).json({ error: "Impossible de lire la transcription" })
  }
})

export default router
