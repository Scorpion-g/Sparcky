const { promisify } = require("node:util");
const gzip = promisify(require("node:zlib").gzip);
const TicketTranscript = require("../models/TicketTranscript");
const { MAX_COMPRESSED_BYTES, RETENTION_MS } = require("../data/transcriptConfig");

/** Enregistre la transcription consultable depuis le panel. */
async function saveTranscript({ channel, html, openedBy, closedBy }) {
  const content = await gzip(html);
  if (content.length > MAX_COMPRESSED_BYTES) {
    throw new Error(`transcription trop volumineuse (${content.length} octets)`);
  }
  const closedAt = new Date();
  await TicketTranscript.create({
    guildId: channel.guild.id,
    channelId: channel.id,
    channelName: channel.name,
    openedBy,
    closedBy,
    closedAt,
    expiresAt: new Date(closedAt.getTime() + RETENTION_MS),
    content,
  });
}

module.exports = { saveTranscript };
