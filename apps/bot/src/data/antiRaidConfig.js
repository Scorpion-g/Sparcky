module.exports = {
  // Une vague = JOIN_THRESHOLD arrivées en moins de JOIN_WINDOW_MS
  JOIN_THRESHOLD: 8,
  JOIN_WINDOW_MS: 30_000,
  // Durée pendant laquelle les arrivées restent bloquées après la dernière vague détectée
  LOCKDOWN_MS: 5 * 60_000,
};
