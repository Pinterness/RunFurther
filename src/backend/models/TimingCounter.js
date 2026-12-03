const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  seq: { type: Number, default: 0, min: 0 },
});
schema.index({ eventId: 1 }, { unique: true });
module.exports = mongoose.models.TimingCounter || mongoose.model('TimingCounter', schema);
