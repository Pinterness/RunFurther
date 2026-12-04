const mongoose = require('mongoose');
// Cấu hình riêng tránh sửa Event.js đang thuộc P28; không chứa dữ liệu sức khỏe.
const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
  days: { type: Number, min: 30, max: 180, default: 90, validate: Number.isInteger },
  revision: { type: Number, default: 0 },
}, { versionKey: false });
module.exports = mongoose.models.MedicalRetention || mongoose.model('MedicalRetention', schema);
