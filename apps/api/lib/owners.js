const BOT_OWNER_IDS = ["857574003162349588", "313768826477150218"]

export function isBotOwner(userId) {
  return BOT_OWNER_IDS.includes(userId) || Boolean(process.env.OWNER_ID && userId === process.env.OWNER_ID)
}
