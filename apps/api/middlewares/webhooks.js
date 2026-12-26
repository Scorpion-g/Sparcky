import { createHash, createHmac, timingSafeEqual } from "node:crypto"

function safeEqual(a, b) {
  const digest = v => createHash("sha256").update(String(v ?? "")).digest()
  return timingSafeEqual(digest(a), digest(b))
}

// Sans secret configuré, un webhook est refusé : jamais ouvert par défaut.
function missingSecret(res, name) {
  console.error(`Webhook refusé : ${name} n'est pas configuré`)
  return res.status(503).json({ error: "Webhook non configuré" })
}

export function verifyGithubSignature(req, res, next) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET
  if (!secret) return missingSecret(res, "GITHUB_WEBHOOK_SECRET")

  const expected = `sha256=${createHmac("sha256", secret).update(req.rawBody ?? "").digest("hex")}`
  if (!safeEqual(req.headers["x-hub-signature-256"], expected)) {
    return res.status(401).json({ error: "Signature invalide" })
  }
  next()
}

export function verifyTopggAuth(req, res, next) {
  const secret = process.env.TOPGG_WEBHOOK_AUTH
  if (!secret) return missingSecret(res, "TOPGG_WEBHOOK_AUTH")
  if (!safeEqual(req.headers.authorization, secret)) {
    return res.status(401).json({ error: "Unauthorized" })
  }
  next()
}
