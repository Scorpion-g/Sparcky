import test, { after, before } from "node:test"
import assert from "node:assert/strict"
import { gzipSync } from "node:zlib"
import axios, { AxiosError } from "axios"
import jwt from "jsonwebtoken"
import { Binary, ObjectId } from "mongodb"
import { INTERNAL_KEY_HEADER, encrypt, getInternalKey } from "@sparcky/database"
import { setDbForTests } from "../lib/mongo.js"

process.env.JWT_SECRET = "test-secret"
process.env.DISCORD_BOT_TOKEN = "bot-token"

const GUILD = "100000000000000001"
const OTHER = "100000000000000002"
const CHANNEL = "200000000000000001"

let botReply = { status: 200, data: { success: true } }
let calls = []
axios.defaults.adapter = async config => {
  calls.push(config)
  const reply = (status, data) => {
    const response = { status, data, headers: {}, config }
    if (status >= 400) throw new AxiosError(`HTTP ${status}`, "ERR", config, null, response)
    return response
  }
  if (config.url.endsWith("/users/@me/guilds")) return reply(200, [{ id: GUILD, permissions: "32" }, { id: OTHER, permissions: "32" }])
  if (config.url.endsWith(`/channels/${CHANNEL}`)) return reply(200, { guild_id: GUILD })
  if (config.url.endsWith("/internal/tickets/close")) return reply(botReply.status, botReply.data)
  return reply(500, {})
}

const doc = {
  _id: new ObjectId(), guildId: GUILD, channelId: "1", channelName: "ticket-bob", openedBy: "bob", closedBy: "staff",
  closedAt: new Date(), expiresAt: new Date(), content: new Binary(gzipSync("<p>é</p>"))
}
setDbForTests({
  collection: () => ({
    find: query => ({ sort: () => ({ limit: () => ({ toArray: async () => (query.guildId === GUILD ? [doc] : []) }) }) }),
    findOne: async query => (doc._id.equals(query._id) && query.guildId === GUILD ? doc : null)
  })
})

const { default: app } = await import("../app.js")
let server
before(async () => {
  server = app.listen(0, "127.0.0.1")
  await new Promise(r => server.once("listening", r))
})
after(() => server.close())

async function call(method, path) {
  const token = jwt.sign({ id: "1", username: "admin", access_token: encrypt("t") }, process.env.JWT_SECRET)
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/guilds/${path}`, { method, headers: { Authorization: `Bearer ${token}` } })
  return { status: res.status, type: res.headers.get("content-type"), body: await res.json() }
}

test("liste sans contenu, puis lecture en JSON", async () => {
  const { body } = await call("GET", `${GUILD}/tickets/transcripts`)
  assert.equal(body.transcripts.length, 1)
  assert.equal(body.transcripts[0].channelName, "ticket-bob")
  assert.ok(!("content" in body.transcripts[0]))

  const read = await call("GET", `${GUILD}/tickets/transcripts/${body.transcripts[0].id}`)
  assert.match(read.type, /application\/json/)
  assert.equal(read.body.html, "<p>é</p>")
})

test("une transcription n'est lisible que depuis son serveur", async () => {
  assert.equal((await call("GET", `${OTHER}/tickets/transcripts/${doc._id}`)).status, 404)
  assert.equal((await call("GET", `${GUILD}/tickets/transcripts/invalide`)).status, 404)
})

test("fermer depuis le panel passe par le bot, sans supprimer le salon directement", async () => {
  calls = []
  assert.equal((await call("DELETE", `${GUILD}/tickets/${CHANNEL}`)).status, 200)
  const request = calls.find(c => c.url.endsWith("/internal/tickets/close"))
  assert.equal(request.headers[INTERNAL_KEY_HEADER], getInternalKey())
  assert.deepEqual(JSON.parse(request.data), { guildId: GUILD, channelId: CHANNEL, closedBy: "admin" })
  assert.ok(!calls.some(c => c.method === "delete"))

  botReply = { status: 409, data: { error: "déjà en cours" } }
  const refused = await call("DELETE", `${GUILD}/tickets/${CHANNEL}`)
  assert.deepEqual([refused.status, refused.body.error], [409, "déjà en cours"])
  botReply = { status: 500, data: "x" }
  assert.equal((await call("DELETE", `${GUILD}/tickets/${CHANNEL}`)).status, 502)
})
