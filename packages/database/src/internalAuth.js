const { createHmac, timingSafeEqual } = require("node:crypto");

const INTERNAL_KEY_HEADER = "x-internal-key";

/** Clé des appels API -> bot, dérivée du secret que les deux services partagent déjà. */
function getInternalKey() {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET manquant");
  return createHmac("sha256", process.env.JWT_SECRET).update("sparcky-internal-api").digest("hex");
}

function isInternalKey(value) {
  const expected = Buffer.from(getInternalKey());
  const received = Buffer.from(String(value ?? ""));
  return received.length === expected.length && timingSafeEqual(received, expected);
}

module.exports = { INTERNAL_KEY_HEADER, getInternalKey, isInternalKey };
