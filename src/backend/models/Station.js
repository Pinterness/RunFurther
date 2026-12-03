const mongoose = require('mongoose');
const { STATION_KINDS } = require('../../lib/stationKinds.cjs');

const stationSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  name: { type: String, required: true, trim: true, maxlength: 150 },
  km: { type: Number, required: true, min: 0, validate: Number.isFinite },
  kind: { type: String, required: true, enum: Object.keys(STATION_KINDS) },
}, { timestamps: true });
stationSchema.index({ eventId: 1, km: 1 });
module.exports = mongoose.models.Station || mongoose.model('Station', stationSchema);
