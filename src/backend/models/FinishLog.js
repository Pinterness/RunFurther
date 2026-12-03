const mongoose = require('mongoose');
const { UUID } = require('../lib/raceOpsFields');

const historySchema = new mongoose.Schema({
  action: { type: String, required: true },
  clientId: { type: String, required: true, lowercase: true, match: UUID },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true },
  at: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: 500 },
  before: { type: mongoose.Schema.Types.Mixed, required: true },
  after: { type: mongoose.Schema.Types.Mixed, required: true },
}, { _id: false });
const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  clientId: { type: String, required: true, trim: true, lowercase: true, match: UUID },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true },
  categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventCategory', required: true },
  wave: { type: String, trim: true, maxlength: 30, default: '' },
  startGunId: { type: mongoose.Schema.Types.ObjectId, ref: 'StartGun', required: true },
  startGunRevision: { type: Number, required: true, min: 1 },
  seq: { type: Number, required: true, min: 1 },
  tappedAt: { type: Date, required: true },
  receivedAt: { type: Date, required: true },
  bibNumber: { type: String, trim: true, uppercase: true, maxlength: 30, default: null },
  registrationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration', default: null },
  gunTime: { type: String, required: true },
  gunTimeSec: { type: Number, required: true, min: 0 },
  cutOffExceeded: { type: Boolean, default: false },
  undoneAt: { type: Date, default: null },
  undoneBy: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', default: null },
  supersededBy: { type: mongoose.Schema.Types.ObjectId, ref: 'FinishLog', default: null },
  revision: { type: Number, default: 1, min: 1 },
  history: { type: [historySchema], default: [] },
  // Bản chụp để hoàn tác đúng kết quả trước đó, kể cả kết quả nhập tay không có FinishLog.
  previousResult: { type: mongoose.Schema.Types.Mixed, default: null, select: false },
  previousFinishLogId: { type: mongoose.Schema.Types.ObjectId, ref: 'FinishLog', default: null, select: false },
  resultRevision: { type: Number, default: null, select: false },
}, { timestamps: true });
schema.index({ eventId: 1, clientId: 1 }, { unique: true });
schema.index({ eventId: 1, seq: 1 }, { unique: true });
schema.index({ eventId: 1, updatedAt: 1, _id: 1 });
schema.index({ eventId: 1, registrationId: 1 });
module.exports = mongoose.models.FinishLog || mongoose.model('FinishLog', schema);
