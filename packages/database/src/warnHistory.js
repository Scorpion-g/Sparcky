const MAX_HISTORY_ENTRIES = 200;
const LEGACY_UNWARN_PREFIX = "Unwarn: ";

/**
 * Opérateur $push ajoutant une entrée datée à l'historique, à combiner avec le $inc du compteur.
 * @param {{ type: "warn"|"unwarn", count?: number, reason?: string, moderatorId: string, moderatorName: string }} entry
 */
function pushWarnHistory({ type, count = 1, reason = "", moderatorId, moderatorName }) {
  const entry = { type, count, reason, moderatorId, moderatorName, date: new Date() };
  return { history: { $each: [entry], $slice: -MAX_HISTORY_ENTRIES } };
}

// Avant l'historique, seule la raison était enregistrée : ni date, ni auteur
function fromLegacyReason(text) {
  const isUnwarn = text.startsWith(LEGACY_UNWARN_PREFIX);
  return {
    type: isUnwarn ? "unwarn" : "warn",
    count: 1,
    reason: isUnwarn ? text.slice(LEGACY_UNWARN_PREFIX.length) : text,
    moderatorId: null,
    moderatorName: null,
    date: null,
  };
}

/** Historique complet d'une fiche de warns, du plus récent au plus ancien. */
function listWarnHistory(warnDoc) {
  const dated = (warnDoc?.history || []).map(({ type, count, reason, moderatorId, moderatorName, date }) => ({
    type, count, reason, moderatorId, moderatorName, date,
  }));
  return [...(warnDoc?.raison || []).map(fromLegacyReason), ...dated].reverse();
}

module.exports = { pushWarnHistory, listWarnHistory };
