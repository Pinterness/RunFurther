// Báo cáo một bài đăng (P20). Tách khỏi Report của chat vì Report bắt buộc có conversationId và message.seq. Dùng lại
// danh sách lý do, độ dài ghi chú và thời hạn 12 tháng của Report, và cũng lưu bản chụp chữ của bài, để Super Admin xử
// lý được kể cả khi tác giả đã xóa bài. Index unique { người báo cáo, bài } chặn báo cáo trùng.
const mongoose = require('mongoose');
const { REASONS, NOTE_MAX } = require('./Report');

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const STATUSES = ['OPEN', 'DISMISSED', 'HIDDEN', 'LOCKED'];

const postReportSchema = new mongoose.Schema(
  {
    reporterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reportedUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    postId: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
    snapshot: {
      text: { type: String, required: true },
      postedAt: { type: Date, required: true },
    },
    reason: { type: String, enum: REASONS, required: true },
    note: { type: String, default: '', maxlength: NOTE_MAX },
    status: { type: String, enum: STATUSES, default: 'OPEN' },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    handledAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, default: () => new Date(Date.now() + YEAR_MS) },
  },
  { timestamps: true },
);

postReportSchema.index({ reporterId: 1, postId: 1 }, { unique: true });
// Hàng chờ của Super Admin: theo trạng thái, mới nhất trước.
postReportSchema.index({ status: 1, createdAt: -1 });
// Xử lý một báo cáo thì đóng luôn các báo cáo đang mở khác của cùng bài.
postReportSchema.index({ postId: 1, status: 1 });
postReportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.PostReport || mongoose.model('PostReport', postReportSchema);
module.exports.STATUSES = STATUSES;
