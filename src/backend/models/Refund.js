const mongoose = require('mongoose');

// Mỗi đơn chỉ được hoàn một lần (P24). bookingId unique là lớp chặn hoàn đôi thứ hai, bên cạnh idempotencyKey
// 'refund:<bookingId>' của Ledger. Bản ghi này cũng là sổ đối soát với chủ giải: đơn trả qua chuyển khoản thì tiền
// nằm ở ngân hàng chủ giải, nền tảng ứng tiền hoàn vào ví nên chủ giải còn nợ nền tảng organizerOwes.
const refundSchema = new mongoose.Schema(
  {
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true },
    registrationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration', default: null },
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    // Người nhận tiền: người đang giữ vé, có thể khác người đặt đơn nếu vé đã bán lại qua marketplace.
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: ['SELF_CANCEL', 'EVENT_CANCELLED'], required: true },
    paymentMethod: { type: String, trim: true },
    paidAmount: { type: Number, required: true, min: 0 },
    // Số tiền thực cộng vào ví = paidAmount trừ phần điểm thưởng không thu lại được.
    amount: { type: Number, required: true, min: 0 },
    // Phần bị khóa trong amount: chỉ dùng mua vé, không rút về ngân hàng.
    lockedAmount: { type: Number, default: 0, min: 0 },
    pointsReturned: { type: Number, default: 0, min: 0 },
    pointsRevoked: { type: Number, default: 0, min: 0 },
    pointsShortfallDeducted: { type: Number, default: 0, min: 0 },
    organizerOwes: { type: Number, default: 0, min: 0 },
    settlement: { type: String, enum: ['NONE', 'OWED', 'SETTLED'], default: 'NONE' },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

refundSchema.index({ bookingId: 1 }, { unique: true });
refundSchema.index({ eventId: 1, createdAt: -1 });
refundSchema.index({ recipientId: 1, reason: 1, createdAt: -1 });

module.exports = mongoose.models.Refund || mongoose.model('Refund', refundSchema);
