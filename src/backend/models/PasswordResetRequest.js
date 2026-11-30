// Yêu cầu quên mật khẩu do khách gửi từ màn đăng nhập (P19, không gửi mail). Super Admin xem trong tab Người dùng,
// xác minh người gửi rồi đặt lại mật khẩu; đặt lại xong thì yêu cầu thành DONE.
// Chỉ lưu khi email có tài khoản. Mỗi tài khoản có tối đa một yêu cầu OPEN (index duy nhất có điều kiện); gửi lại thì
// cập nhật ghi chú và tăng requestCount. Yêu cầu tự xóa sau 30 ngày kể từ lần cập nhật cuối.
const mongoose = require('mongoose');

const RETENTION_SECONDS = 30 * 24 * 60 * 60;

const passwordResetRequestSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    note: { type: String, trim: true, maxlength: 500, default: '' },
    requestCount: { type: Number, default: 1, min: 1 },
    status: { type: String, enum: ['OPEN', 'DONE', 'DISMISSED'], default: 'OPEN' },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    handledAt: { type: Date, default: null },
  },
  { timestamps: true },
);

passwordResetRequestSchema.index({ userId: 1 }, { unique: true, partialFilterExpression: { status: 'OPEN' } });
passwordResetRequestSchema.index({ status: 1, updatedAt: -1 });
passwordResetRequestSchema.index({ updatedAt: 1 }, { expireAfterSeconds: RETENTION_SECONDS });

module.exports = mongoose.models.PasswordResetRequest || mongoose.model('PasswordResetRequest', passwordResetRequestSchema);
