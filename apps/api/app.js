import express from "express"
import cors from "cors"
import authRoutes from "./routes/auth.js"

import meRoutes from "./routes/me.js"
import guildRoutes from "./routes/guilds.js"
import logsRoutes from "./routes/logs.js"
import devDbRoutes from "./routes/devDb.js"
import economyRoutes from "./routes/economy.js"
import featureRoutes from "./routes/features.js"
import topggRoutes from "./routes/topgg.js"
import ticketTranscriptRoutes from "./routes/ticketTranscripts.js"
import { authenticate } from "./middlewares/auth.js"
import { requireGuildAdmin } from "./middlewares/guildAccess.js"

const app = express()

app.use(cors())
app.use(
  express.json({
    // Corps brut nécessaire à la vérification de signature des webhooks
    verify: (req, _res, buf) => {
      req.rawBody = buf
    }
  })
)

app.get("/ping", (_req, res) => res.json({ ok: true }))

app.use("/auth", authRoutes)

// Contrôle d'accès central : couvre toute route /guilds/:guildId, présente ou future.
// Doit rester AVANT les routeurs ci-dessous.
app.use("/api/guilds/:guildId", authenticate, requireGuildAdmin)

app.use("/api", meRoutes)
app.use("/api", guildRoutes)
app.use("/api", logsRoutes)
app.use("/api", devDbRoutes)
app.use("/api", economyRoutes)
app.use("/api", featureRoutes)
app.use("/api", ticketTranscriptRoutes)
app.use("/api", topggRoutes)

export default app
