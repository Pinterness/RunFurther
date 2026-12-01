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

// Một yêu cầu rút tiền ví về ngân hàng. Tiền bị giữ (ghi DEBIT vào Ledger) ngay lúc tạo; Super Admin chuyển khoản
// ngoài hệ thống rồi bấm "Đã chuyển" (PAID), hoặc từ chối (REJECTED); người dùng tự hủy khi còn chờ (CANCELLED).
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
      enum: ['PENDING', 'PAID', 'REJECTED', 'CANCELLED'],
      default: 'PENDING',
    },
    adminNote: { type: String, trim: true, maxlength: 500 },
    // Mã giao dịch của lần chuyển khoản tay, bắt buộc khi bấm "Đã chuyển" để đối chiếu sao kê.
    transferRef: { type: String, trim: true, maxlength: 100 },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    decidedAt: Date,
  },
  { timestamps: true },
);

withdrawalRequestSchema.index({ userId: 1, status: 1 });
// Mỗi người chỉ có một yêu cầu đang chờ: hai yêu cầu gửi cùng lúc thì yêu cầu sau gặp lỗi trùng khóa (11000).
withdrawalRequestSchema.index(
  { userId: 1 },
  { unique: true, partialFilterExpression: { status: 'PENDING' }, name: 'one_pending_per_user' },
);
// Hàng chờ của Super Admin lọc theo trạng thái, mới nhất trước.
withdrawalRequestSchema.index({ status: 1, createdAt: -1 });

module.exports =
  mongoose.models.WithdrawalRequest ||
  mongoose.model('WithdrawalRequest', withdrawalRequestSchema);
