const mongoose = require("mongoose");

// Salons créés par le bot, mémorisés pour être supprimés même après un redémarrage
const tempVoiceChannelSchema = new mongoose.Schema({
  channelId: { type: String, required: true, unique: true },
  guildId: { type: String, required: true },
});

module.exports = mongoose.model("TempVoiceChannel", tempVoiceChannelSchema, "tempvoicechannels");
