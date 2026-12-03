const mongoose = require('mongoose');
const { UUID } = require('../lib/raceOpsFields');

const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  clientId: { type: String, required: true, trim: true, lowercase: true, match: UUID },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true },
  action: { type: String, required: true },
  target: { type: String, required: true },
  requestHash: { type: String, required: true },
  response: { type: mongoose.Schema.Types.Mixed, required: true },
}, { timestamps: true });
schema.index({ eventId: 1, clientId: 1 }, { unique: true });
module.exports = mongoose.models.TimingCommand || mongoose.model('TimingCommand', schema);
