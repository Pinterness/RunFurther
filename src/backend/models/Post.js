// Bài đăng cộng đồng (P20): chỉ có chữ, vì ảnh đang lưu Buffer trong Atlas Free 512 MB. Tác giả phải có hồ sơ cộng
// đồng; tắt hồ sơ là xóa hẳn bài (communityService.deleteMine). Super Admin ẩn bài bằng hiddenAt, không xóa, để bản
// chụp trong báo cáo vẫn đối chiếu được với bài gốc.
const mongoose = require('mongoose');

const TEXT_MAX = 500;

const postSchema = new mongoose.Schema(
  {
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true, minlength: 1, maxlength: TEXT_MAX },
    likeCount: { type: Number, default: 0, min: 0 },
    // Số bình luận chưa bị ẩn (P27).
    commentCount: { type: Number, default: 0, min: 0 },
    reportCount: { type: Number, default: 0, min: 0 },
    hiddenAt: { type: Date, default: null },
    hiddenBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Dành cho diễn đàn theo giải (P27); bảng tin chung chỉ lấy bài không gắn giải.
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', default: null },
  },
  { timestamps: true },
);

// Bảng tin chung: mới nhất trước, _id phá hòa. Bài trên một hồ sơ: lọc theo tác giả rồi cùng thứ tự đó.
postSchema.index({ createdAt: -1, _id: -1 });
postSchema.index({ authorId: 1, createdAt: -1, _id: -1 });
// Diễn đàn của một giải (P27): đi thẳng vào bài của giải đó thay vì quét bảng tin chung rồi lọc.
postSchema.index({ eventId: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.models.Post || mongoose.model('Post', postSchema);
module.exports.TEXT_MAX = TEXT_MAX;
