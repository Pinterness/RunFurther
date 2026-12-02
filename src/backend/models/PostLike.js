// Một lượt thích (P20). Index unique { postId, userId } làm cho một người thích cùng bài nhiều lần (kể cả hai request
// song song) chỉ có một dòng; Post.likeCount chỉ tăng khi dòng này thật sự được tạo.
const mongoose = require('mongoose');

const postLikeSchema = new mongoose.Schema(
  {
    postId: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

postLikeSchema.index({ postId: 1, userId: 1 }, { unique: true });
// Tắt hồ sơ cộng đồng phải tìm được mọi lượt thích của người đó để trừ lại likeCount.
postLikeSchema.index({ userId: 1 });

module.exports = mongoose.models.PostLike || mongoose.model('PostLike', postLikeSchema);
