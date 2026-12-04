const mongoose = require('mongoose');
const { TRIAGE, PROBLEMS } = require('../../lib/staffMedical.cjs');
// Cộng ngay trong transaction mở ca: TTL có thể xóa bất cứ lúc nào mà thống kê không mất hoặc đếm lại.
const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, required: true },
  triage: { type: String, enum: Object.keys(TRIAGE), required: true },
  problem: { type: String, enum: Object.keys(PROBLEMS), required: true },
  count: { type: Number, min: 0, default: 0 },
}, { versionKey: false });
schema.index({ eventId: 1, triage: 1, problem: 1 }, { unique: true });
module.exports = mongoose.models.MedicalStats || mongoose.model('MedicalStats', schema);
