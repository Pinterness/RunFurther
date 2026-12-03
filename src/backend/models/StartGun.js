const mongoose = require('mongoose');
const { UUID } = require('../lib/raceOpsFields');

const historySchema = new mongoose.Schema({
  revision: { type: Number, required: true, min: 1 },
  startedAt: { type: Date, required: true },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true },
  clientId: { type: String, required: true, lowercase: true, match: UUID },
  recordedAt: { type: Date, required: true },
}, { _id: false });
const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventCategory', required: true },
  wave: { type: String, trim: true, maxlength: 30, default: '' },
  startedAt: { type: Date, required: true },
  revision: { type: Number, default: 1, min: 1 },
  locked: { type: Boolean, default: false },
  history: { type: [historySchema], default: [] },
}, { timestamps: true });
schema.index({ eventId: 1, categoryId: 1, wave: 1 }, { unique: true });
module.exports = mongoose.models.StartGun || mongoose.model('StartGun', schema);
