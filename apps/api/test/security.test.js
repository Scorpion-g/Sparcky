import test, { after, before, beforeEach } from "node:test"
import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import axios, { AxiosError } from "axios"
import jwt from "jsonwebtoken"
import { encrypt } from "@sparcky/database"

process.env.JWT_SECRET = "test-secret"
process.env.DISCORD_BOT_TOKEN = "bot-token"
delete process.env.NODE_ENV
delete process.env.ENABLE_DEV_DB_ADMIN
delete process.env.MONGODB_URI // toute route atteignant la base échoue en 500

const OWN = "100000000000000001"
const OTHER = "100000000000000002"
const MEMBER_ONLY = "100000000000000003"
const OWN_CHANNEL = "200000000000000001"
const OTHER_CHANNEL = "200000000000000002"
const OWNER_ID = "857574003162349588"

// --- Faux Discord : aucun appel réseau ---
let calls = []
axios.defaults.adapter = async config => {
  const path = new URL(config.url).pathname.replace(/^\/api(\/v10)?/, "")
  calls.push(`${config.method.toUpperCase()} ${path}`)
  const reply = (status, data) => {
    const response = { status, data, headers: {}, config, statusText: "" }
    if (status >= 400) throw new AxiosError(`HTTP ${status}`, "ERR", config, null, response)
    return response
  }
  if (path === "/users/@me/guilds") {
    if (String(config.headers.Authorization).includes("revoked")) return reply(401, {})
    return reply(200, [
      { id: OWN, permissions: "32" },
      { id: MEMBER_ONLY, permissions: "2048" }
    ])
  }
  if (path === "/oauth2/token") return reply(200, { access_token: "discord-secret" })
  if (path === "/users/@me") return reply(200, { id: "1", username: "u", avatar: null })
  if (config.method === "get" && path === `/channels/${OWN_CHANNEL}`) return reply(200, { guild_id: OWN })
  if (config.method === "get" && path === `/channels/${OTHER_CHANNEL}`) return reply(200, { guild_id: OTHER })
  return reply(200, { id: "300000000000000001" })
}

const { default: app } = await import("../app.js")
const routers = await Promise.all(
  ["guilds", "logs", "economy", "features"].map(async f => (await import(`../routes/${f}.js`)).default)
)

let server
let base
before(async () => {
  server = app.listen(0, "127.0.0.1")
  await new Promise(r => server.once("listening", r))
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())
beforeEach(() => {
  calls = []
})

const sign = (id = "1", token = "user-token") =>
  jwt.sign({ id, username: "u", access_token: encrypt(token) }, process.env.JWT_SECRET)

function call(method, path, { token, body, headers } = {}) {
  return fetch(base + path, {
    method,
    redirect: "manual",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
  })
}

test("toutes les routes de serveur refusent anonymes et non-administrateurs", async () => {
  const routes = routers
    .flatMap(r => r.stack)
    .filter(l => l.route?.path.startsWith("/guilds/:guildId"))
    .flatMap(l => Object.keys(l.route.methods).map(m => [m.toUpperCase(), l.route.path]))
  assert.ok(routes.length > 30, `seulement ${routes.length} routes trouvées`)

  for (const [method, path] of routes) {
    const url = guild => `/api${path.replace(":guildId", guild).replace(/:\w+/g, OWN_CHANNEL)}`
    assert.equal((await call(method, url(OWN))).status, 401, `anonyme ${method} ${path}`)
    for (const guild of [OTHER, MEMBER_ONLY]) {
      assert.equal((await call(method, url(guild), { token: sign() })).status, 403, `${method} ${path}`)
    }
  }
  assert.ok(calls.every(c => c === "GET /users/@me/guilds"))
})

test("un administrateur accède à son serveur, une session révoquée non", async () => {
  const path = `/api/guilds/${OWN}/trivia/default-questions`
  assert.equal((await call("GET", path, { token: sign() })).status, 200)
  assert.equal((await call("GET", path, { token: sign("1", "revoked") })).status, 401)
})

test("un salon d'un autre serveur est refusé", async () => {
  const token = sign()
  for (const channelId of [OTHER_CHANNEL, "../guilds/1"]) {
    const res = await call("POST", `/api/guilds/${OWN}/embed`, { token, body: { channelId, title: "x" } })
    assert.equal(res.status, 400)
  }
  assert.equal((await call("DELETE", `/api/guilds/${OWN}/tickets/${OTHER_CHANNEL}`, { token })).status, 400)
  assert.ok(!calls.some(c => /^(POST|DELETE)/.test(c)))

  assert.equal((await call("DELETE", `/api/guilds/${OWN}/tickets/${OWN_CHANNEL}`, { token })).status, 200)
  assert.ok(calls.includes(`DELETE /channels/${OWN_CHANNEL}`))
})

test("les routes de debug n'existent plus et dev-db est réservé et désactivé par défaut", async () => {
  assert.equal((await call("GET", "/api/debug/mongo/collections", { token: sign() })).status, 404)
  assert.equal((await call("GET", "/api/dev-db/collections")).status, 401)
  process.env.ENABLE_DEV_DB_ADMIN = "true"
  assert.equal((await call("GET", "/api/dev-db/collections", { token: sign() })).status, 403)
  delete process.env.ENABLE_DEV_DB_ADMIN

  const { assertDevDbAdminEnabled } = await import("../lib/devDbAdmin.js")
  assert.throws(assertDevDbAdminEnabled, { status: 403 })
  assert.notEqual((await call("GET", "/api/dev-db/collections", { token: sign(OWNER_ID) })).status, 200)
})

test("le webhook GitHub exige un secret et une signature valide", async () => {
  const body = JSON.stringify({ zen: "é" })
  const send = sig =>
    call("POST", "/api/webhooks/github", {
      body,
      headers: { "x-github-event": "ping", ...(sig ? { "x-hub-signature-256": sig } : {}) }
    })
  delete process.env.GITHUB_WEBHOOK_SECRET
  assert.equal((await send()).status, 503)
  process.env.GITHUB_WEBHOOK_SECRET = "s"
  assert.equal((await send()).status, 401)
  assert.equal((await send("sha256=00")).status, 401)
  assert.equal((await send(`sha256=${createHmac("sha256", "s").update(body).digest("hex")}`)).status, 200)
})

test("le webhook Top.gg exige son secret", async () => {
  const send = auth => call("POST", "/api/topgg/webhook", { body: {}, headers: auth ? { Authorization: auth } : {} })
  delete process.env.TOPGG_WEBHOOK_AUTH
  assert.equal((await send()).status, 503)
  process.env.TOPGG_WEBHOOK_AUTH = "s"
  assert.equal((await send("faux")).status, 401)
  assert.equal((await send("s")).status, 400) // authentifié, mais sans utilisateur
})

test("OAuth : state obligatoire, token Discord chiffré et hors de la query string", async () => {
  const start = await call("GET", "/auth/discord")
  const state = new URL(start.headers.get("location")).searchParams.get("state")
  const cookie = start.headers.get("set-cookie").split(";")[0]
  assert.ok(state)

  assert.equal((await call("GET", `/auth/discord/callback?code=c&state=${state}`)).status, 400)
  assert.equal((await call("GET", "/auth/discord/callback?code=c&state=faux", { headers: { cookie } })).status, 400)

  const ok = await call("GET", `/auth/discord/callback?code=c&state=${state}`, { headers: { cookie } })
  const target = new URL(ok.headers.get("location"))
  assert.equal(target.search, "")
  const token = new URLSearchParams(target.hash.slice(1)).get("token")
  assert.notEqual(jwt.decode(token).access_token, "discord-secret")

  const me = await (await call("GET", "/api/me", { token })).json()
  assert.equal(me.user.id, "1")
  assert.ok(!("access_token" in me.user))
})

test("OAuth : un second chargement de l'URL de retour reçoit la même session", async () => {
  const start = await call("GET", "/auth/discord")
  const state = new URL(start.headers.get("location")).searchParams.get("state")
  const cookie = start.headers.get("set-cookie").split(";")[0]
  const path = `/auth/discord/callback?code=double&state=${state}`

  const simultaneous = await Promise.all([1, 2].map(() => call("GET", path, { headers: { cookie } })))
  const later = await call("GET", path, { headers: { cookie } })
  const locations = [...simultaneous, later].map(r => r.headers.get("location"))
  assert.match(locations[0], /#token=/)
  assert.equal(new Set(locations).size, 1)
  assert.equal(calls.filter(c => c === "POST /oauth2/token").length, 1)

  // Un autre navigateur ne peut pas rejouer ce lien
  assert.equal((await call("GET", path)).status, 400)
  assert.equal((await call("GET", path, { headers: { cookie: "oauth_state=autre" } })).status, 400)
})
