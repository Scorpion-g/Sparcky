const mongoose = require("mongoose");

const ticketTranscriptSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  channelId: { type: String, required: true },
  channelName: { type: String, required: true },
  openedBy: { type: String, default: null },
  closedBy: { type: String, required: true },
  closedAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  content: { type: Buffer, required: true }, // HTML compressé (gzip)
});

ticketTranscriptSchema.index({ guildId: 1, closedAt: -1 });
// Suppression automatique par MongoDB à la date d'expiration
ticketTranscriptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("TicketTranscript", ticketTranscriptSchema, "tickettranscripts");
