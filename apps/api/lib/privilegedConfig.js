// Le panel renvoie toute la config à chaque enregistrement : seuls les changements
// sont contrôlés, pour ne pas bloquer un gestionnaire qui modifie un autre réglage.

const text = value => String(value ?? "")

function rconSettings(minecraft = {}) {
  const { rconEnabled, rconPassword, roleSync, boostReward } = minecraft ?? {}
  return JSON.stringify({
    rconEnabled: Boolean(rconEnabled),
    rconPassword: rconPassword || null,
    roleSync: (roleSync ?? []).map(s => [s?.roleId, s?.groupName, s?.addCommand, s?.removeCommand].map(text)),
    boostReward: [Boolean(boostReward?.enabled), text(boostReward?.command)]
  })
}

function rconTarget(minecraft) {
  return `${text(minecraft?.ip).toLowerCase()}:${minecraft?.rconPort || 25575}`
}

/**
 * Récompenses de niveau nouvelles ou déplacées. Le niveau compte : abaisser celui
 * d'un rôle existant suffirait sinon à l'obtenir.
 */
function changedLevelRewards(current, next, field) {
  const key = reward => `${Number(reward.level)}|${text(reward[field])}`
  const known = new Set((current?.levelRoles ?? []).map(key))
  return (next.levelRoles ?? []).filter(r => r[field] && !known.has(key(r))).map(r => r[field])
}

/** Vrai si le changement touche à ce que le bot exécute, ou à qui il envoie le mot de passe RCON. */
export function changesRcon(current, next) {
  if (next.minecraft) {
    if (rconSettings(current?.minecraft) !== rconSettings(next.minecraft)) return true
    const hasPassword = Boolean(current?.minecraft?.rconPassword)
    if (hasPassword && rconTarget(current.minecraft) !== rconTarget(next.minecraft)) return true
  }
  return changedLevelRewards(current, next, "mcCommand").length > 0
}

/** Rôles que ce changement ferait nouvellement distribuer par le bot. */
export function newlyGrantedRoles(current, next) {
  const added = changedLevelRewards(current, next, "roleId")
  if (next.autoRole && next.autoRole !== current?.autoRole) added.push(next.autoRole)
  return [...new Set(added)]
}
