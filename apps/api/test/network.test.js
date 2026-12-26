import test from "node:test"
import assert from "node:assert/strict"
import net from "node:net"
import axios from "axios"
import jwt from "jsonwebtoken"
import { encrypt } from "@sparcky/database"
import { setDbForTests } from "../lib/mongo.js"
import { isPrivateAddress, resolvePublicHost } from "../lib/networkGuard.js"

process.env.JWT_SECRET = "test-secret"
const GUILD = "100000000000000001"

test("les adresses internes sont reconnues", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.18.0.2", "192.168.1.1", "169.254.169.254", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:ac12:2"]) {
    assert.equal(isPrivateAddress(ip), true, ip)
  }
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(isPrivateAddress(ip), false, ip)
  }
})

test("un hôte privé n'est accepté que s'il est explicitement autorisé", async () => {
  await assert.rejects(resolvePublicHost("localhost"), /réseau interne/)
  await assert.rejects(resolvePublicHost("2130706433"), /réseau interne|introuvable/)
  process.env.MC_ALLOWED_PRIVATE_HOSTS = "autre, 127.0.0.1"
  assert.equal(await resolvePublicHost("127.0.0.1"), "127.0.0.1")
  delete process.env.MC_ALLOWED_PRIVATE_HOSTS
})

test("ping et RCON : pas de réseau interne, mot de passe jamais envoyé ailleurs", async t => {
  axios.defaults.adapter = async config => ({ status: 200, data: [{ id: GUILD, owner: true }], headers: {}, config })
  const minecraft = { ip: "mc.example.com", rconPort: 25575, rconEnabled: true, rconPassword: encrypt("secret-rcon") }
  setDbForTests({ collection: () => ({ findOne: async () => ({ guildId: GUILD, minecraft }) }) })

  // Faux serveur de l'attaquant : ne doit jamais recevoir le mot de passe enregistré
  let received = ""
  const rogue = net.createServer(s => {
    s.on("error", () => {})
    s.on("data", d => {
      received += d.toString("latin1")
      s.destroy()
    })
  })
  await new Promise(r => rogue.listen(0, "127.0.0.1", r))
  const { default: app } = await import("../app.js")
  const server = app.listen(0, "127.0.0.1")
  await new Promise(r => server.once("listening", r))
  t.after(() => {
    server.close()
    rogue.close()
    delete process.env.MC_ALLOWED_PRIVATE_HOSTS
  })

  const token = jwt.sign({ id: "1", access_token: "t" }, process.env.JWT_SECRET)
  const post = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/guilds/${GUILD}/minecraft/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
    return { status: res.status, body: await res.json() }
  }
  const port = rogue.address().port

  const ping = await post("test", { ip: "127.0.0.1", port })
  assert.equal(ping.status, 200)
  assert.equal(ping.body.online, false)
  assert.match(ping.body.error, /réseau interne/)

  process.env.MC_ALLOWED_PRIVATE_HOSTS = "127.0.0.1"
  assert.equal((await post("test-rcon", { ip: "127.0.0.1", rconPort: port })).status, 400)
  assert.equal(received, "")

  // Une valeur chiffrée fournie par l'appelant est envoyée telle quelle, pas déchiffrée
  await post("test-rcon", { ip: "127.0.0.1", rconPort: port, rconPassword: minecraft.rconPassword })
  assert.ok(received.includes(minecraft.rconPassword))
  assert.ok(!received.includes("secret-rcon"))
})
