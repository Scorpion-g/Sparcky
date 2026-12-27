const { Schema, model } = require('mongoose');

const warnSchema = new Schema({
	userId: {
		type: String,
		required: true,
	},
	guildId: {
		type: String,
		required: true,
	},
	warn: {
		type: Number,
		default: 0,
	},
	unwarn: {
		type: Number,
		default: 0,
	},
	raison: {
		type: [String],
		default:[],
	},
});

// Un seul document par membre et par serveur, même si deux actions le créent en même temps
warnSchema.index({ userId: 1, guildId: 1 }, { unique: true });

module.exports = model('warn', warnSchema);
