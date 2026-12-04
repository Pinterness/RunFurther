const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  registrationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration', required: true },
  stationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Station', required: true },
  passedAt: { type: Date, required: true },
  late: { type: Boolean, default: false },
  cutoffAt: { type: Date, default: null },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true },
}, { timestamps: true });
// Hai máy ở cùng trạm không thể ghi hai lượt cho một người, kể cả khi dùng UUID khác nhau.
schema.index({ registrationId: 1, stationId: 1 }, { unique: true });
schema.index({ eventId: 1, stationId: 1, passedAt: -1 });
schema.index({ eventId: 1, stationId: 1, registrationId: 1 });
module.exports = mongoose.models.CheckpointPass || mongoose.model('CheckpointPass', schema);
