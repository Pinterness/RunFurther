const mongoose = require('mongoose');
const { STATION_KINDS } = require('../../lib/stationKinds.cjs');

const stationSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  name: { type: String, required: true, trim: true, maxlength: 150 },
  km: { type: Number, required: true, min: 0, validate: Number.isFinite },
  kind: { type: String, required: true, enum: Object.keys(STATION_KINDS) },
  checkpointCutoffs: { type: [new mongoose.Schema({
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventCategory', required: true },
    minutesAfterGun: { type: Number, required: true, min: 0, validate: Number.isFinite },
  }, { _id: false })], default: [], validate: rows => new Set(rows.map(row => String(row.categoryId))).size === rows.length },
}, { timestamps: true });
stationSchema.index({ eventId: 1, km: 1 });
module.exports = mongoose.models.Station || mongoose.model('Station', stationSchema);
