// Bình luận một cấp dưới bài đăng (P27): chỉ có chữ, 1–300 ký tự. Super Admin ẩn bằng hiddenAt (không xóa) để bản chụp
// trong báo cáo vẫn đối chiếu được. Post.commentCount chỉ đếm bình luận chưa bị ẩn.
const mongoose = require('mongoose');

const TEXT_MAX = 300;

const postCommentSchema = new mongoose.Schema(
  {
    postId: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true, minlength: 1, maxlength: TEXT_MAX },
    hiddenAt: { type: Date, default: null },
    hiddenBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

// Bình luận của một bài theo thứ tự cũ trước mới sau; _id phá hòa khi cùng mili giây.
postCommentSchema.index({ postId: 1, createdAt: 1, _id: 1 });
// Tắt hồ sơ phải tìm được mọi bình luận của người đó.
postCommentSchema.index({ authorId: 1 });

module.exports = mongoose.models.PostComment || mongoose.model('PostComment', postCommentSchema);
module.exports.TEXT_MAX = TEXT_MAX;
