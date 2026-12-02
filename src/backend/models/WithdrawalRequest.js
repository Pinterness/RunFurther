const mongoose = require('mongoose');

// Tài khoản ngân hàng người dùng muốn nhận tiền. Đây là dữ liệu nhạy cảm: chỉ chủ yêu cầu và Super Admin xem,
// danh sách của người dùng chỉ hiện 4 số cuối.
const bankSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    accountNumber: { type: String, required: true, trim: true, maxlength: 30 },
    accountName: { type: String, required: true, trim: true, maxlength: 100 },
  },
  { _id: false },
);

// Một yêu cầu rút tiền ví về ngân hàng. Tiền bị giữ (ghi DEBIT vào Ledger) ngay lúc tạo (PENDING). Super Admin bấm
// "Nhận xử lý" (PROCESSING) rồi mới chuyển khoản ngoài hệ thống và bấm "Đã chuyển" (PAID), hoặc từ chối (REJECTED).
// Người dùng chỉ tự hủy được khi còn PENDING (CANCELLED): nếu hủy được lúc admin đang chuyển, nền tảng trả tiền hai lần.
// Từ chối và hủy đều hoàn lại số tiền đã giữ.
const withdrawalRequestSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: {
      type: Number,
      required: true,
      min: 1,
      validate: { validator: Number.isSafeInteger, message: 'Số tiền rút phải là số nguyên VND.' },
    },
    bank: { type: bankSchema, required: true },
    status: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'PAID', 'REJECTED', 'CANCELLED'],
      default: 'PENDING',
    },
    adminNote: { type: String, trim: true, maxlength: 500 },
    // Mã giao dịch của lần chuyển khoản tay, bắt buộc khi bấm "Đã chuyển" để đối chiếu sao kê.
    transferRef: { type: String, trim: true, uppercase: true, maxlength: 100 },
    // Super Admin đã nhận xử lý và lúc nhận.
    claimedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    claimedAt: Date,
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    decidedAt: Date,
  },
  { timestamps: true },
);

withdrawalRequestSchema.index({ userId: 1, status: 1 });
// Mỗi người chỉ có một yêu cầu còn mở (đang chờ hoặc đang chuyển): hai yêu cầu gửi cùng lúc thì yêu cầu sau gặp lỗi
// trùng khóa (11000). Đặt tên mới thay cho index cũ one_pending_per_user (chỉ tính PENDING), vì đổi điều kiện của index
// cùng tên thì MongoDB báo lỗi lúc khởi động. Index cũ còn trên Atlas chỉ chặn hai yêu cầu PENDING, điều index mới cũng
// chặn, nên để nguyên không ảnh hưởng.
withdrawalRequestSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['PENDING', 'PROCESSING'] } }, name: 'one_open_per_user' },
);
// Một mã giao dịch ngân hàng chỉ xác nhận một yêu cầu "Đã chuyển"; chỉ tính khi đã có mã.
withdrawalRequestSchema.index(
  { transferRef: 1 },
  { unique: true, partialFilterExpression: { transferRef: { $type: 'string' } }, name: 'transfer_ref_unique' },
);
// Hàng chờ của Super Admin lọc theo trạng thái, mới nhất trước.
withdrawalRequestSchema.index({ status: 1, createdAt: -1 });

module.exports =
  mongoose.models.WithdrawalRequest ||
  mongoose.model('WithdrawalRequest', withdrawalRequestSchema);
