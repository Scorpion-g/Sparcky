module.exports = {
  FETCH_TIMEOUT_MS: 10_000,
  // Au-delà, une alerte qui n'a pas pu partir est abandonnée
  MAX_VIDEO_AGE_MS: 24 * 60 * 60 * 1000,
  MAX_VIDEOS_PER_CHECK: 3,
  // Salon supprimé, accès ou permission manquants : inutile de réessayer
  PERMANENT_DISCORD_ERRORS: [10003, 50001, 50013],
};
