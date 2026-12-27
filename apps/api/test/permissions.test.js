import test, { after, before, beforeEach } from "node:test"
import assert from "node:assert/strict"
import axios from "axios"
import jwt from "jsonwebtoken"
import { encrypt } from "@sparcky/database"
import { setDbForTests } from "../lib/mongo.js"
import { PERMISSION_ERRORS } from "../lib/permissionErrors.js"

process.env.JWT_SECRET = "test-secret"
process.env.DISCORD_BOT_TOKEN = "bot-token"

const GUILD = "100000000000000001"
const CHANNEL = "200000000000000001"
const BOT = "300000000000000009"
const LOW = "400000000000000001"
const STAFF = "400000000000000002"
const HIGH = "400000000000000003"
const BOT_ROLE = "400000000000000004"
const MANAGED = "400000000000000005"
const ROLES = [
  { id: GUILD, position: 0 },
  { id: LOW, position: 1 },
  { id: MANAGED, position: 1, managed: true },
  { id: STAFF, position: 5 },
  { id: HIGH, position: 8 },
  { id: BOT_ROLE, position: 10 }
]
const ACCOUNTS = {
  manager: { id: "300000000000000001", guild: { permissions: "32" }, roles: [STAFF] },
  admin: { id: "300000000000000002", guild: { permissions: "8" }, roles: [STAFF] },
  owner: { id: "300000000000000003", guild: { permissions: "0", owner: true }, roles: [] }
}

let discordDown = false
axios.defaults.adapter = async config => {
  const path = new URL(config.url).pathname.replace(/^\/api(\/v10)?/, "")
  const reply = data => ({ status: 200, data, headers: {}, config })
  const auth = String(config.headers.Authorization)
  if (path === "/users/@me/guilds") return reply([{ id: GUILD, ...ACCOUNTS[auth.replace("Bearer ", "")].guild }])
  if (path === "/users/@me") return reply({ id: BOT })
  if (path === `/guilds/${GUILD}/roles`) {
    if (discordDown) throw new Error("Discord indisponible")
    return reply(ROLES)
  }
  if (path === `/guilds/${GUILD}/members/${BOT}`) return reply({ roles: [BOT_ROLE] })
  const member = Object.values(ACCOUNTS).find(a => path === `/guilds/${GUILD}/members/${a.id}`)
  if (member) return reply({ roles: member.roles })
  if (path === `/channels/${CHANNEL}`) return reply({ guild_id: GUILD })
  return reply({ id: "500000000000000001" })
}

// --- Fausse base : un document par collection, écritures enregistrées ---
let docs
let writes
const fakeDb = {
  collection: name => ({
    findOne: async query => (name === "shopitems" && !query.itemId ? null : docs[name] ?? null),
    insertOne: async doc => writes.push({ name, doc }),
    updateOne: async (_query, update) => writes.push({ name, doc: update.$set })
  })
}

const { default: app } = await import("../app.js")
let server
before(async () => {
  setDbForTests(fakeDb)
  server = app.listen(0, "127.0.0.1")
  await new Promise(r => server.once("listening", r))
})
after(() => server.close())

const savedPassword = encrypt("secret")
beforeEach(() => {
  discordDown = false
  writes = []
  docs = {
    guildconfigurations: {
      guildId: GUILD,
      autoRole: HIGH,
      levelRoles: [{ level: 50, roleId: HIGH, mcCommand: "give {player} diamond" }],
      minecraft: {
        enabled: true, ip: "mc.example.org", port: 25565, rconEnabled: true, rconPort: 25575, rconPassword: savedPassword,
        roleSync: [{ roleId: LOW, groupName: "vip", addCommand: "a", removeCommand: "b" }]
      }
    },
    shopitems: { guildId: GUILD, itemId: "i1", name: "Kit", price: 5, type: "minecraft", roleId: null, minecraftCommand: "give {player} dirt" }
  }
})

async function call(account, method, path, body) {
  const { id } = ACCOUNTS[account]
  const token = jwt.sign({ id, username: account, access_token: encrypt(account) }, process.env.JWT_SECRET)
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/guilds/${GUILD}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body)
  })
  return { status: res.status, body: await res.json() }
}
const assertRefused = (res, error) => assert.deepEqual([res.status, res.body.error, writes.length], [403, error, 0])

test("rcon-exec est réservé aux administrateurs", async () => {
  docs.guildconfigurations = null
  assertRefused(await call("manager", "POST", "/minecraft/rcon-exec", { command: "op x" }), PERMISSION_ERRORS.ADMIN_ONLY)
  for (const account of ["admin", "owner"]) {
    assert.equal((await call(account, "POST", "/minecraft/rcon-exec", { command: "list" })).status, 400) // autorisé, RCON non configuré
  }
})

test("boutique : commandes Minecraft réservées aux administrateurs", async () => {
  const item = { name: "Op", price: 0, type: "minecraft", minecraftCommand: "op {player}" }
  assertRefused(await call("manager", "POST", "/shop", item), PERMISSION_ERRORS.ADMIN_ONLY)
  assertRefused(await call("manager", "PUT", "/shop/i1", { minecraftCommand: "op {player}" }), PERMISSION_ERRORS.ADMIN_ONLY)
  assert.equal((await call("manager", "PUT", "/shop/i1", { ...docs.shopitems, price: 9 })).status, 200)
  assert.equal((await call("admin", "POST", "/shop", item)).status, 200)
})

test("boutique : une commande cachée dans un objet reste bloquée au changement de type", async () => {
  docs.shopitems = { ...docs.shopitems, type: "item", minecraftCommand: "op {player}" }
  assertRefused(await call("manager", "PUT", "/shop/i1", { type: "minecraft" }), PERMISSION_ERRORS.ADMIN_ONLY)
})

test("les rôles distribués respectent la hiérarchie sur chaque route", async () => {
  const routes = roleId => [
    ["/shop", { name: "R", price: 1, type: "role", roleId }],
    ["/giveaways", { channelId: CHANNEL, prize: "R", rewardType: "role", rewardRoleId: roleId }],
    ["/reaction-roles/send", { channelId: CHANNEL, roles: [{ roleId: LOW }, { roleId }] }],
    ["/forms/send", { channelId: CHANNEL, targetChannelId: CHANNEL, fields: [{ label: "q" }], roleToGiveOnAccept: roleId }]
  ]
  for (const [path, body] of routes(HIGH)) {
    assertRefused(await call("manager", "POST", path, body), PERMISSION_ERRORS.ROLE_ABOVE_YOU)
  }
  for (const [path, body] of routes(LOW)) {
    const { status } = await call("manager", "POST", path, body)
    assert.ok(status < 300, `${path} : ${status}`)
  }
})

test("rôles : propriétaire, rôle du bot, rôle géré, inconnu et panne Discord", async () => {
  const add = (account, roleId) => call(account, "POST", "/shop", { name: "R", price: 1, type: "role", roleId })
  assertRefused(await add("owner", BOT_ROLE), PERMISSION_ERRORS.ROLE_ABOVE_BOT)
  assertRefused(await add("owner", MANAGED), PERMISSION_ERRORS.ROLE_MANAGED)
  assertRefused(await add("owner", GUILD), PERMISSION_ERRORS.ROLE_MANAGED)
  assertRefused(await add("owner", "400000000000000099"), PERMISSION_ERRORS.ROLE_INVALID)
  assertRefused(await add("owner", ""), PERMISSION_ERRORS.ROLE_INVALID)
  assert.equal((await add("owner", HIGH)).status, 200)
  writes = []
  discordDown = true
  assert.equal((await add("owner", LOW)).status, 502)
  assert.equal(writes.length, 0)
})

test("config : un gestionnaire enregistre les autres réglages sans être bloqué", async () => {
  const { body } = await call("manager", "GET", "/config")
  assert.notEqual(body.config.minecraft.rconPassword, savedPassword)
  const res = await call("manager", "PUT", "/config", { ...body.config, dailyAmount: 42 })
  assert.equal(res.status, 200)
  assert.equal(writes[0].doc.dailyAmount, 42)
  assert.equal(writes[0].doc.minecraft.rconPassword, savedPassword)
})

test("config : les changements RCON sont réservés aux administrateurs", async () => {
  const { config } = (await call("manager", "GET", "/config")).body
  const changes = [
    { ip: "pirate.example.org" },
    { rconPort: 1234 },
    { rconEnabled: false },
    { rconPassword: "autre" },
    { rconPassword: "" },
    { roleSync: [{ roleId: LOW, groupName: "admin" }] },
    { boostReward: { enabled: true, command: "op {player}" } }
  ]
  for (const change of changes) {
    const body = { ...config, minecraft: { ...config.minecraft, ...change } }
    assertRefused(await call("manager", "PUT", "/config", body), PERMISSION_ERRORS.ADMIN_ONLY)
    assert.equal((await call("admin", "PUT", "/config", body)).status, 200, JSON.stringify(change))
    writes = []
  }
  const levelRoles = [{ level: 1, roleId: LOW, mcCommand: "op {player}" }]
  assertRefused(await call("manager", "PUT", "/config", { ...config, levelRoles }), PERMISSION_ERRORS.ADMIN_ONLY)
})

test("config : rôle automatique et rôles de niveau contrôlés seulement s'ils changent", async () => {
  docs.guildconfigurations.autoRole = null
  docs.guildconfigurations.levelRoles = [{ level: 50, roleId: HIGH }]
  const { config } = (await call("manager", "GET", "/config")).body
  const put = change => call("manager", "PUT", "/config", { ...config, ...change })
  assertRefused(await put({ autoRole: HIGH }), PERMISSION_ERRORS.ROLE_ABOVE_YOU)
  assertRefused(await put({ levelRoles: [{ level: 1, roleId: HIGH }] }), PERMISSION_ERRORS.ROLE_ABOVE_YOU)
  assert.equal((await put({ autoRole: LOW })).status, 200)
  assert.equal((await put({ levelRoles: [] })).status, 200)
})

test("config : les logs du serveur s'enregistrent, activés par défaut", async () => {
  const { config } = (await call("manager", "GET", "/config")).body
  assert.equal(config.serverLogs.channelId, null)
  const serverLogs = { channelId: CHANNEL, roles: false, inconnu: 1 }
  assert.equal((await call("manager", "PUT", "/config", { ...config, serverLogs })).status, 200)
  assert.deepEqual(writes[0].doc.serverLogs, { channelId: CHANNEL, messages: true, members: true, roles: false })
})
