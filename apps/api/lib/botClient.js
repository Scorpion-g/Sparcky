import axios from "axios"
import { INTERNAL_KEY_HEADER, getInternalKey } from "@sparcky/database"

const BOT_INTERNAL_URL = process.env.BOT_INTERNAL_URL || "http://bot:3000"
// Une longue conversation peut demander de nombreux appels à Discord
const CLOSE_TIMEOUT_MS = 55_000

/** Demande au bot d'archiver puis de supprimer un ticket. */
export function closeTicketWithBot(payload) {
  return axios.post(`${BOT_INTERNAL_URL}/internal/tickets/close`, payload, {
    headers: { [INTERNAL_KEY_HEADER]: getInternalKey() },
    timeout: CLOSE_TIMEOUT_MS
  })
}
