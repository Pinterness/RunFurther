const mongoose = require('mongoose');
const { UUID } = require('../lib/raceOpsFields');
const { staffRoles } = require('../services/staffPolicy');

const broadcastSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, immutable: true },
  audience: { type: mongoose.Schema.Types.Mixed, required: true, validate: {
    validator: value => value === 'ALL' || (Array.isArray(value) && value.length > 0 && value.every(role => staffRoles.includes(role))),
    message: 'Đối tượng nhận phải là ALL hoặc danh sách vai trò hợp lệ.',
  } },
  message: { type: String, trim: true, required: true, maxlength: 2000 },
  // Mã nhân sự cũng có thể soạn tin, nên người tạo và người đọc cùng tham chiếu EventAccount.
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true, immutable: true },
  clientId: { type: String, required: true, trim: true, lowercase: true, match: UUID, immutable: true },
  requestHash: { type: String, required: true, match: /^[a-f\d]{64}$/, select: false, immutable: true },
  readBy: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount' }], default: [] },
}, { timestamps: true });
broadcastSchema.index({ eventId: 1, clientId: 1 }, { unique: true });
broadcastSchema.index({ eventId: 1, updatedAt: 1, _id: 1 });
module.exports = mongoose.models.OpsBroadcast || mongoose.model('OpsBroadcast', broadcastSchema);
