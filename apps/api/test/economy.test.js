// Base réelle requise : MONGO_TEST_URI=mongodb://127.0.0.1:27017/sparcky_test npm test
import test from "node:test"
import assert from "node:assert/strict"
import axios from "axios"
import jwt from "jsonwebtoken"
import { MongoClient } from "mongodb"
import { setDbForTests } from "../lib/mongo.js"
import { setGuildConfig } from "../lib/guildConfigRepo.js"

const uri = process.env.MONGO_TEST_URI
const GUILD = "100000000000000001"
const USER = "300000000000000001"

test("boutique, soldes et trivia côté API", { skip: !uri && "MONGO_TEST_URI non défini" }, async t => {
  process.env.JWT_SECRET = "test-secret"
  axios.defaults.adapter = async config => ({ status: 200, data: [{ id: GUILD, owner: true }], headers: {}, config })
  const client = await MongoClient.connect(uri)
  const db = client.db(`${client.db().databaseName}_api_test`)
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

  const token = jwt.sign({ id: "1", access_token: "t" }, process.env.JWT_SECRET)
  const post = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/guilds/${GUILD}/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
    return { status: res.status, body: await res.json() }
  }

  await t.test("un article peut être créé, une seule fois par nom", async () => {
    const created = await post("shop", { name: " Épée ", price: 10 })
    assert.equal(created.status, 200)
    assert.equal(created.body.item.guildId, GUILD)
    assert.equal(await db.collection("shopitems").countDocuments({ guildId: GUILD, name: "Épée" }), 1)
    assert.equal((await post("shop", { name: "Épée", price: 10 })).status, 400)
    assert.equal((await post("shop", { name: 3, price: 10 })).status, 400)
  })

  await t.test("les ajustements de solde simultanés s'additionnent, sans passer sous 0", async () => {
    const adjust = (action, amount) => post("economy/balance", { userId: USER, action, amount })
    await adjust("set", 100)
    await Promise.all(Array.from({ length: 10 }, () => adjust("add", 10)))
    assert.equal((await adjust("remove", 50)).body.balance, 150)
    assert.equal((await adjust("remove", 500)).body.balance, 0)
  })

  await t.test("enregistrer la configuration ne touche pas à la question en cours", async () => {
    const configs = db.collection("guildconfigurations")
    await configs.insertOne({ guildId: GUILD, activeTrivia: { messageId: "m1" } })
    await setGuildConfig(GUILD, { trivia: { enabled: true } })
    assert.equal((await configs.findOne({ guildId: GUILD })).activeTrivia.messageId, "m1")
  })
})
