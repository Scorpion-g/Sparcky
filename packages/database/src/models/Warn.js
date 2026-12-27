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
	// Anciennes raisons, sans date ni auteur. Les nouvelles vont dans `history`.
	raison: {
		type: [String],
		default:[],
	},
	history: {
		type: [
			{
				_id: false,
				type: { type: String, enum: ['warn', 'unwarn'], required: true },
				count: { type: Number, default: 1 },
				reason: { type: String, default: '' },
				moderatorId: { type: String, default: null },
				moderatorName: { type: String, default: null },
				date: { type: Date, required: true },
			},
		],
		default: [],
	},
});

// Un seul document par membre et par serveur, même si deux actions le créent en même temps
warnSchema.index({ userId: 1, guildId: 1 }, { unique: true });

module.exports = model('warn', warnSchema);
