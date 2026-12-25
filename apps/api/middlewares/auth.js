import jwt from "jsonwebtoken"
import { decrypt } from "@sparcky/database"

export function authenticate(req, res, next) {
  const authHeader = req.headers.authorization

  if (!authHeader) {
    return res.status(401).json({ error: "Missing Authorization header" })
  }

  // Supporte: "Bearer <token>" (standard)
  const parts = authHeader.split(" ").filter(Boolean)
  const token = parts.length >= 2 ? parts[1] : null

  if (!token) {
    return res.status(401).json({ error: "Missing token" })
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET)
    // Le token Discord est chiffré dans le JWT (les anciens JWT en clair restent lisibles)
    req.user = { ...payload, access_token: decrypt(payload.access_token) }
  } catch (e) {
    if (e?.name === "TokenExpiredError") {
      return res.status(401).json({ error: "Token expired" })
    }
    return res.status(401).json({ error: "Invalid token" })
  }
  next()
}
