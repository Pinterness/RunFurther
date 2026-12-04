// Dọn dấu vết cộng đồng của một người khi tắt hồ sơ (P20). Tắt hồ sơ là xóa hẳn (spec D2), nên bài của người đó, lượt
// thích trên các bài đó và lượt thích người đó đặt cho bài người khác đều bị xóa, và likeCount của các bài kia được trừ
// lại. Báo cáo bài (PostReport) giữ nguyên, vì đã có bản chụp và tự xóa sau 12 tháng.
// Tách khỏi postService để communityService gọi được mà không tạo vòng phụ thuộc (postService cần communityService).
const mongoose = require('mongoose');
const Post = require('../models/Post');
const PostLike = require('../models/PostLike');
const PostComment = require('../models/PostComment');
const Follow = require('../models/Follow');
const { queueImageRemoval } = require('./contentImages');

/**
 * @param {unknown} userId Người tắt hồ sơ.
 * @param {import('mongoose').ClientSession} session Chạy trong cùng transaction với việc xóa hồ sơ.
 * @returns {Promise<void>}
 */
async function removeCommunityContent(userId, session) {
  const ownPostIds = await Post.find({ authorId: userId }).session(session).distinct('_id');
  if (ownPostIds.length) {
    const ids = await Post.find({ _id: { $in: ownPostIds }, 'image.publicId': { $exists: true } }).session(session).distinct('image.publicId');
    await queueImageRemoval(ids, session);
    await PostLike.deleteMany({ postId: { $in: ownPostIds } }, { session });
    await PostComment.deleteMany({ postId: { $in: ownPostIds } }, { session });
  }
  await Post.deleteMany({ authorId: userId }, { session });

  // Bình luận của người này trên bài người khác (P27): trừ commentCount theo số bình luận chưa bị ẩn ở từng bài.
  const counted = await PostComment.aggregate([
    { $match: { authorId: new mongoose.Types.ObjectId(String(userId)), hiddenAt: null } },
    { $group: { _id: '$postId', n: { $sum: 1 } } },
  ]).session(session);
  if (counted.length) {
    await Post.bulkWrite(counted.map(({ _id, n }) => ({ updateOne: { filter: { _id }, update: [{ $set: { commentCount: { $max: [0, { $subtract: ['$commentCount', n] }] } } }] } })), { session });
  }
  await PostComment.deleteMany({ authorId: userId }, { session });
  // Quan hệ theo dõi cả hai chiều (P27).
  await Follow.deleteMany({ $or: [{ followerId: userId }, { followeeId: userId }] }, { session });

  // Mỗi người chỉ có một lượt thích cho mỗi bài (index unique), nên trừ 1 cho mỗi bài là đúng số đã thích.
  const likedPostIds = await PostLike.find({ userId }).session(session).distinct('postId');
  if (likedPostIds.length) {
    await Post.updateMany({ _id: { $in: likedPostIds }, likeCount: { $gt: 0 } }, { $inc: { likeCount: -1 } }, { session });
    await PostLike.deleteMany({ userId }, { session });
  }
}

module.exports = { removeCommunityContent };
