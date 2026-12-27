// Base réelle requise : MONGO_TEST_URI=mongodb://127.0.0.1:27017/sparcky_test npm test
import test from "node:test"
import assert from "node:assert/strict"
import axios from "axios"
import jwt from "jsonwebtoken"
import { MongoClient } from "mongodb"
import { encrypt } from "@sparcky/database"
import { setDbForTests } from "../lib/mongo.js"

const uri = process.env.MONGO_TEST_URI
const GUILD = "100000000000000001"
const BOB = "300000000000000001"

test("historique des warns côté panel", { skip: !uri && "MONGO_TEST_URI non défini" }, async t => {
  process.env.JWT_SECRET = "test-secret"
  process.env.DISCORD_BOT_TOKEN = "bot-token"
  axios.defaults.adapter = async config => {
    const isGuildList = config.url.endsWith("/users/@me/guilds")
    return { status: 200, data: isGuildList ? [{ id: GUILD, owner: true }] : { id: BOB, username: "bob" }, headers: {}, config }
  }
  const client = await MongoClient.connect(uri)
  const db = client.db("sparcky_api_warns_test")
  await db.dropDatabase()
  setDbForTests(db)
  const { default: app } = await import("../app.js")
  const server = app.listen(0, "127.0.0.1")
  await new Promise(r => server.once("listening", r))
  t.after(async () => {
    server.close()
    await db.dropDatabase()
    await client.close()
  })
  const token = jwt.sign({ id: "9", username: "admin", access_token: encrypt("t") }, process.env.JWT_SECRET)
  const call = async (method, path) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/guilds/${GUILD}/${path}`, { method, headers: { Authorization: `Bearer ${token}` } })
    return { status: res.status, body: await res.json() }
  }

  await db.collection("warns").insertOne({ guildId: GUILD, userId: BOB, warn: 1, raison: ["ancien"] })
  const revoke = () => call("POST", `moderation/warns/${BOB}/revoke`)
  // Deux clics simultanés ne retirent qu'un warn
  const statuses = (await Promise.all([revoke(), revoke()])).map(r => r.status).sort()
  assert.deepEqual(statuses, [200, 404])

  const [member] = (await call("GET", "moderation/warns")).body.warns
  assert.equal(member.warnCount, 0)
  assert.deepEqual(member.history.map(e => [e.type, e.moderatorName]), [["unwarn", "admin"], ["warn", null]])

  const { body } = await call("GET", "logs")
  const events = (body.logs ?? body.events).filter(e => e.source === "warn")
  assert.deepEqual(events.map(e => e.actionType), ["UNWARN"])
})
