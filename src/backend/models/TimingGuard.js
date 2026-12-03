const mongoose = require('mongoose');

// Súng và ghi đích tranh cùng guard của cự ly, tránh kiểm xong rồi súng bị đổi trước lúc lưu log.
// Đợt đã có log được giữ vĩnh viễn ở đây, kể cả sau hoàn tác hoặc khi log chưa có BIB.
const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventCategory', required: true },
  revision: { type: Number, default: 0 },
  finishedWaves: { type: [String], default: [] },
});
schema.index({ eventId: 1, categoryId: 1 }, { unique: true });
module.exports = mongoose.models.TimingGuard || mongoose.model('TimingGuard', schema);
