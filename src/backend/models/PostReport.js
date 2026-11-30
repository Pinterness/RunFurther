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
    // Báo cáo một bình luận của bài (P27); null là báo cáo chính bài. snapshot.text khi đó là chữ của bình luận.
    commentId: { type: mongoose.Schema.Types.ObjectId, ref: 'PostComment', default: null },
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

// Mỗi người một báo cáo cho mỗi thứ bị báo cáo (bài, hoặc một bình luận của bài). Index cũ { reporterId, postId } của P20
// chặn việc báo cáo bình luận của bài mình đã báo cáo, nên server gỡ nó lúc khởi động (dropLegacyIndexes).
postReportSchema.index({ reporterId: 1, postId: 1, commentId: 1 }, { unique: true, name: 'reporter_target_unique' });
// Hàng chờ của Super Admin: theo trạng thái, mới nhất trước.
postReportSchema.index({ status: 1, createdAt: -1, _id: -1 });
// Xử lý một báo cáo thì đóng luôn các báo cáo đang mở khác của cùng bài.
postReportSchema.index({ postId: 1, status: 1 });
postReportSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.PostReport || mongoose.model('PostReport', postReportSchema);
module.exports.STATUSES = STATUSES;

/**
 * Gỡ index unique cũ { reporterId, postId } (tên mặc định reporterId_1_postId_1) nếu còn. Gọi được nhiều lần: không còn
 * index hay chưa có collection thì không làm gì.
 * @returns {Promise<boolean>} true khi vừa gỡ.
 */
module.exports.dropLegacyIndexes = async function dropLegacyIndexes() {
  const Model = module.exports;
  const indexes = await Model.collection.indexes().catch(() => []);
  if (!indexes.some(index => index.name === 'reporterId_1_postId_1')) return false;
  await Model.collection.dropIndex('reporterId_1_postId_1');
  return true;
};
