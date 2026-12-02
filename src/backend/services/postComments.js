// Bình luận một cấp dưới bài đăng (P27). Cùng luật với đăng bài:
// - Viết bình luận cần đạt postEligible (có hồ sơ, đủ 16 tuổi, chưa bị khóa), trần 60 bình luận mỗi ngày đếm trong
//   MongoDB (CommentDailyCount), và ghi activeAt lên hồ sơ trong cùng transaction để không bao giờ sót bình luận của
//   người vừa tắt hồ sơ.
// - Chỉ bình luận và xem bình luận của bài mình đang thấy được (findVisiblePost). Bình luận của người có Block với người
//   xem, tác giả không còn xem được hay bình luận đã bị Super Admin ẩn thì không hiện.
// - Tác giả bình luận và tác giả bài xóa được bình luận. Post.commentCount chỉ đếm bình luận chưa bị ẩn.
const mongoose = require('mongoose');
const User = require('../models/User');
const RunnerProfile = require('../models/RunnerProfile');
const CommunityProfile = require('../models/CommunityProfile');
const Post = require('../models/Post');
const PostComment = require('../models/PostComment');
const CommentDailyCount = require('../models/CommentDailyCount');
const { TEXT_MAX } = require('../models/PostComment');
const { blockedWith, visibleOwnerMatch } = require('./communityService');
const { findVisiblePost, assertEligible, touchProfile, takeDailySlot, readPostId, postNotFound } = require('./postService');
const { encodeCursor, decodeCursor, cursorFilterAfter } = require('./postCursor');
const transaction = require('./transaction');
const { httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

const PAGE_SIZE = 20;
const PER_DAY = 60;

const readText = raw => {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > TEXT_MAX) throw httpError(400, `Bình luận cần từ 1 đến ${TEXT_MAX} ký tự.`, errorCodes.POST_INVALID);
  return text;
};
const objectId = raw => new mongoose.Types.ObjectId(readPostId(raw));

function presentComment({ comment, user, profile, viewerId }) {
  return {
    id: String(comment._id),
    text: comment.text,
    createdAt: comment.createdAt,
    mine: String(comment.authorId) === String(viewerId),
    // Không trả ảnh đại diện: văn bản đồng ý profile-v2 chỉ hứa ảnh hiện ở hồ sơ, cạnh bài đăng và trong danh sách tin nhắn.
    author: { handle: profile.handle, displayName: user.fullName, avatarTheme: user.avatarTheme ?? 'forest' },
  };
}

/**
 * Bình luận của một bài (GET /api/posts/:id/comments?cursor=), 20 mỗi trang, cũ trước mới sau.
 * @returns {Promise<{ comments: object[], nextCursor: string | null }>}
 */
async function listComments(viewerId, rawPostId, { cursor: rawCursor, now = new Date() } = {}) {
  const post = await findVisiblePost(viewerId, rawPostId, now);
  const cursor = decodeCursor(rawCursor);
  const hidden = await blockedWith(viewerId);
  const rows = await PostComment.aggregate([
    { $match: { postId: post._id, hiddenAt: null, ...(hidden.length ? { authorId: { $nin: hidden } } : {}), ...cursorFilterAfter(cursor) } },
    { $sort: { createdAt: 1, _id: 1 } },
    { $lookup: { from: User.collection.name, localField: 'authorId', foreignField: '_id', as: 'user', pipeline: [{ $project: { fullName: 1, avatarTheme: 1, status: 1 } }] } },
    { $lookup: { from: RunnerProfile.collection.name, localField: 'authorId', foreignField: 'userId', as: 'runner', pipeline: [{ $project: { dob: 1 } }] } },
    { $lookup: { from: CommunityProfile.collection.name, localField: 'authorId', foreignField: 'userId', as: 'profile', pipeline: [{ $project: { handle: 1 } }] } },
    { $set: { user: { $first: '$user' }, runner: { $first: '$runner' }, profile: { $first: '$profile' } } },
    { $match: { ...visibleOwnerMatch(now), 'profile.handle': { $type: 'string' } } },
    { $limit: PAGE_SIZE + 1 },
  ]);
  const shown = rows.slice(0, PAGE_SIZE);
  return {
    comments: shown.map(row => presentComment({ comment: row, user: row.user, profile: row.profile, viewerId })),
    nextCursor: rows.length > PAGE_SIZE ? encodeCursor(shown[shown.length - 1]) : null,
  };
}

/**
 * Viết một bình luận (POST /api/posts/:id/comments).
 * @returns {Promise<{ comment: object }>}
 */
async function createComment(userId, rawPostId, body, { now = new Date() } = {}) {
  const text = readText(body?.text);
  const eligible = await assertEligible(userId, now);
  const post = await findVisiblePost(userId, rawPostId, now, { write: true });
  const comment = await transaction(async session => {
    await touchProfile(userId, now, session);
    await takeDailySlot(userId, now, session, { Counter: CommentDailyCount, perDay: PER_DAY, what: 'bình luận' });
    const [created] = await PostComment.create([{ postId: post._id, authorId: userId, text }], { session });
    const { matchedCount } = await Post.updateOne({ _id: post._id, hiddenAt: null }, { $inc: { commentCount: 1 } }, { session });
    if (!matchedCount) throw postNotFound();
    return created;
  });
  return { comment: presentComment({ comment, user: eligible.user, profile: eligible.profile, viewerId: userId }) };
}

/**
 * Xóa một bình luận (DELETE /api/posts/:id/comments/:cid): tác giả bình luận hay tác giả bài. Người khác nhận cùng 404
 * như bình luận không tồn tại.
 * @returns {Promise<void>}
 */
async function deleteComment(userId, rawPostId, rawCommentId) {
  const postId = objectId(rawPostId), commentId = objectId(rawCommentId);
  await transaction(async session => {
    const [comment, post] = await Promise.all([
      PostComment.findOne({ _id: commentId, postId }).session(session).lean(),
      Post.findById(postId).select({ authorId: 1 }).session(session).lean(),
    ]);
    const allowed = comment && post && [String(comment.authorId), String(post.authorId)].includes(String(userId));
    if (!allowed) throw httpError(404, 'Không tìm thấy bình luận.', errorCodes.POST_NOT_FOUND);
    await PostComment.deleteOne({ _id: commentId }, { session });
    if (!comment.hiddenAt) await Post.updateOne({ _id: postId, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } }, { session });
  });
}

/**
 * Bình luận mà người xem đang thấy được (để báo cáo): bài thấy được, bình luận chưa bị ẩn, không có Block với tác giả.
 * @returns {Promise<{ post: object, comment: object }>}
 */
async function findVisibleComment(viewerId, rawPostId, rawCommentId, now) {
  const post = await findVisiblePost(viewerId, rawPostId, now);
  const commentId = objectId(rawCommentId);
  const comment = await PostComment.findOne({ _id: commentId, postId: post._id, hiddenAt: null }).lean();
  const hidden = comment ? await blockedWith(viewerId) : [];
  if (!comment || hidden.some(id => String(id) === String(comment.authorId))) throw httpError(404, 'Không tìm thấy bình luận.', errorCodes.POST_NOT_FOUND);
  return { post, comment };
}

module.exports = { PER_DAY, listComments, createComment, deleteComment, findVisibleComment };
