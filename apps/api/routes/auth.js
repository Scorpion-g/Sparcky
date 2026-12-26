
import express from "express"
import axios from "axios"
import jwt from "jsonwebtoken"
import { randomBytes } from "node:crypto"
import { encrypt } from "@sparcky/database"

const router = express.Router()

const STATE_COOKIE = "oauth_state"

function readCookie(req, name) {
  const entry = (req.headers.cookie || "")
    .split(";")
    .map(c => c.trim())
    .find(c => c.startsWith(`${name}=`))
  return entry ? entry.slice(name.length + 1) : null
}

function stateCookieOptions(req) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: req.headers["x-forwarded-proto"] === "https",
    path: "/auth"
  }
}

router.get("/discord", (req, res) => {
  // Lie le retour OAuth au navigateur qui a démarré la connexion (anti-CSRF)
  const state = randomBytes(24).toString("hex")
  res.cookie(STATE_COOKIE, state, { ...stateCookieOptions(req), maxAge: 10 * 60 * 1000 })

  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    redirect_uri: process.env.DISCORD_REDIRECT_URI,
    response_type: "code",
    scope: "identify guilds",
    state
  })

  res.redirect(`https://discord.com/oauth2/authorize?${params}`)
})

router.get("/discord/callback", async (req, res) => {
  const { code, state } = req.query
  const expectedState = readCookie(req, STATE_COOKIE)
  res.clearCookie(STATE_COOKIE, stateCookieOptions(req))

  if (!code || !expectedState || state !== expectedState) {
    return res.status(400).send("Connexion expirée ou invalide, veuillez réessayer.")
  }

  try {
    const tokenRes = await axios.post(
      "https://discord.com/api/oauth2/token",
      new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: process.env.DISCORD_REDIRECT_URI
      }),
      { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
    )

    const { access_token } = tokenRes.data

    const userRes = await axios.get(
      "https://discord.com/api/users/@me",
      { headers: { Authorization: `Bearer ${access_token}` } }
    )

    const guildsRes = await axios.get(
      "https://discord.com/api/users/@me/guilds",
      { headers: { Authorization: `Bearer ${access_token}` } }
    )

    const jwtToken = jwt.sign(
      {
        id: userRes.data.id,
        username: userRes.data.username,
        avatar: userRes.data.avatar,
        access_token: encrypt(access_token),
      },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    )

    const frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173"
    // Fragment (#) : jamais transmis aux serveurs ni écrit dans leurs logs
    res.redirect(`${frontendUrl}/login#token=${jwtToken}`)
  } catch (err) {
    // Ne pas journaliser err entier : il contient le client_secret
    console.error("OAuth error:", err?.response?.status, err?.message)
    res.status(500).send("OAuth error")
  }
})

export default router
