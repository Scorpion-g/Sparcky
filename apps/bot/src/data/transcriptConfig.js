module.exports = {
  RETENTION_MS: 180 * 24 * 60 * 60 * 1000,
  // Marge sous la limite de 16 Mo d'un document MongoDB
  MAX_COMPRESSED_BYTES: 10 * 1024 * 1024,
};
