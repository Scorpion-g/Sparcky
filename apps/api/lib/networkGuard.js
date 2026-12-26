import { BlockList, isIP } from "node:net"
import dns from "node:dns/promises"

const blocked = new BlockList()
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4]
]) blocked.addSubnet(net, prefix, "ipv4")
for (const [net, prefix] of [
  ["::", 96], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]
]) blocked.addSubnet(net, prefix, "ipv6")

export function isPrivateAddress(address) {
  const family = isIP(address)
  if (!family) return true
  // BlockList applique aussi les règles IPv4 aux adresses IPv4 mappées (::ffff:a.b.c.d)
  return blocked.check(address, family === 6 ? "ipv6" : "ipv4")
}

function isExplicitlyAllowed(host) {
  return String(process.env.MC_ALLOWED_PRIVATE_HOSTS || "")
    .split(",")
    .map(h => h.trim().toLowerCase())
    .filter(Boolean)
    .includes(String(host).toLowerCase())
}

/**
 * Résout un hôte fourni par un utilisateur et refuse le réseau interne.
 * Retourne l'adresse IP à utiliser pour la connexion.
 */
export async function resolvePublicHost(host) {
  let addresses
  try {
    addresses = await dns.lookup(host, { all: true })
  } catch {
    throw new Error("Adresse du serveur introuvable")
  }
  if (!addresses.length) throw new Error("Adresse du serveur introuvable")
  if (!isExplicitlyAllowed(host) && addresses.some(a => isPrivateAddress(a.address))) {
    throw new Error("Les adresses du réseau interne ne sont pas autorisées")
  }
  return addresses[0].address
}

/** Résout l'enregistrement SRV Minecraft (Java) pour pouvoir contrôler sa cible. */
export async function resolveMinecraftTarget(host, port) {
  if (!isIP(host)) {
    const records = await dns.resolveSrv(`_minecraft._tcp.${host}`).catch(() => [])
    if (records.length) return { host: records[0].name, port: records[0].port }
  }
  return { host, port }
}
