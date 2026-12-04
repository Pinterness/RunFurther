const mongoose = require('mongoose');
const { UUID } = require('../lib/raceOpsFields');
// Biên nhận riêng có cùng hạn xóa với ca, chỉ giữ mã ca; không chép ghi chú vào kho lệnh dùng chung.
const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, required: true },
  accountId: { type: mongoose.Schema.Types.ObjectId, required: true },
  clientId: { type: String, required: true, match: UUID },
  action: { type: String, enum: ['CREATE', 'CLOSE', 'AMBULANCE'], required: true },
  target: { type: String, required: true },
  requestHash: { type: String, required: true, select: false },
  caseId: { type: mongoose.Schema.Types.ObjectId, default: null },
  stationId: { type: mongoose.Schema.Types.ObjectId, default: null },
  notifyAll: { type: Boolean, default: false },
  purgeAt: { type: Date, required: true },
}, { versionKey: false });
schema.index({ eventId: 1, clientId: 1 }, { unique: true });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.models.MedicalCommand || mongoose.model('MedicalCommand', schema);
