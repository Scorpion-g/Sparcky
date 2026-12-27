const mongoose= require('mongoose');

const levelSchema = new mongoose.Schema({
	userId: {
		type: String,
		required: true,
	},
	guildId: {
		type: String,
		required: true,
	},
	xp: {
		type: Number,
		default: 0,
	},
	level: {
		type: Number,
		default: 0,
	},
});

// Un seul document par membre et par serveur, même si deux actions le créent en même temps
levelSchema.index({ userId: 1, guildId: 1 }, { unique: true });

module.exports = mongoose.model('Level', levelSchema,'Level');
