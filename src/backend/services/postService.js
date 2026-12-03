// Luật của bài đăng cộng đồng (P20). Ba nguyên tắc:
//   1. Ai được đăng (postEligible): tài khoản ACTIVE, đủ 16 tuổi, chưa bị khóa, có hồ sơ cộng đồng. Khóa đăng bài và
//      khóa nhắn tin là cùng một cờ ChatMember.lockedAt: Super Admin khóa một lần là chặn cả hai. Không cần bật nhắn tin.
//   2. Ai thấy bài của ai: tác giả phải còn xem được như hồ sơ (ACTIVE, đủ 16 tuổi, còn hồ sơ), giữa người xem và tác
//      giả không có Block chiều nào, bài chưa bị Super Admin ẩn. Lọc ngay trong truy vấn, nên trang nào cũng đủ 20 bài
//      nếu còn.
//   3. Phản hồi chỉ dựng từ danh sách trắng ở presentPost: không có authorId, email hay id người dùng nào.
const mongoose = require('mongoose');
const User = require('../models/User');
const RunnerProfile = require('../models/RunnerProfile');
const CommunityProfile = require('../models/CommunityProfile');
const ChatMember = require('../models/ChatMember');
const Post = require('../models/Post');
const PostLike = require('../models/PostLike');
const PostComment = require('../models/PostComment');
const Event = require('../models/Event');
const Registration = require('../models/Registration');
const { TEXT_MAX } = require('../models/Post');
const { HANDLE_PATTERN } = require('../models/CommunityProfile');
const { MIN_AGE, canSeeProfile, blockedWith, visibleOwnerMatch } = require('./communityService');
const { vnDayStart, secondsToNextDay } = require('./chatLimits');
const PostDailyCount = require('../models/PostDailyCount');
const { encodeCursor, decodeCursor, cursorFilter } = require('./postCursor');
const { blockedBetween } = require('./chatGate');
const transaction = require('./transaction');
const { isAtLeastAge } = require('../lib/age');
const { avatarUrlOf } = require('./avatar');
const { attachImage, postImageUrl, queueImageRemoval, uploadContentImage } = require('./contentImages');
const { httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

const PAGE_SIZE = 20;
const PER_DAY = 20;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000; // giờ Việt Nam là UTC+7, không có giờ mùa hè

const SELF_ERRORS = {
  INACTIVE: [errorCodes.POST_LOCKED, 'Tài khoản của bạn hiện không đăng bài được.'],
  AGE: [errorCodes.POST_AGE_REQUIRED, 'Bạn cần đủ 16 tuổi và có ngày sinh trong hồ sơ người chạy để đăng bài.'],
  LOCKED: [errorCodes.POST_LOCKED, 'Quyền đăng bài và nhắn tin của bạn đang bị khóa.'],
  PROFILE: [errorCodes.POST_PROFILE_REQUIRED, 'Bạn cần bật hồ sơ cộng đồng trong tab Cộng đồng trước khi đăng bài.'],
};

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const profileNotFound = () => httpError(404, 'Không tìm thấy hồ sơ.', errorCodes.COMMUNITY_NOT_FOUND);
// Mọi trường hợp không thấy bài (id sai, bài bị ẩn, đã xóa, có Block, không phải bài của mình khi xóa) trả cùng một
// 404, để người gọi không đoán được bài nào đang tồn tại hay mình có bị chặn không.
const postNotFound = () => httpError(404, 'Không tìm thấy bài viết.', errorCodes.POST_NOT_FOUND);

/**
 * Người này có đăng bài được không, và nếu không thì vì sao. LOCKED đứng trước PROFILE, để người bị khóa tắt hồ sơ vẫn
 * thấy mình đang bị khóa (tắt hồ sơ không phải cách né khóa).
 * @param {string} userId
 * @param {{ now?: Date }} [options]
 * @returns {Promise<{ ok: true, user: object, profile: object } | { ok: false, reason: string }>}
 */
async function postEligible(userId, { now = new Date() } = {}) {
  const [user, runner, member, profile] = await Promise.all([
    User.findById(userId).select({ status: 1, fullName: 1, avatarTheme: 1, avatar: 1 }).lean(),
    RunnerProfile.findOne({ userId }).select({ dob: 1 }).lean(),
    ChatMember.findOne({ userId }).select({ lockedAt: 1 }).lean(),
    CommunityProfile.findOne({ userId }).select({ handle: 1 }).lean(),
  ]);
  if (user?.status !== 'ACTIVE') return { ok: false, reason: 'INACTIVE' };
  if (!isAtLeastAge(runner?.dob, MIN_AGE, now)) return { ok: false, reason: 'AGE' };
  if (member?.lockedAt) return { ok: false, reason: 'LOCKED' };
  if (!profile) return { ok: false, reason: 'PROFILE' };
  return { ok: true, user, profile };
}

// Ném lỗi 403 nói rõ lý do (đó là thông tin của chính người gọi), hoặc trả kết quả postEligible khi đạt.
async function assertEligible(userId, now) {
  const eligible = await postEligible(userId, { now });
  if (eligible.ok) return eligible;
  const [code, message] = SELF_ERRORS[eligible.reason];
  throw httpError(403, message, code);
}

function readPostId(raw) {
  if (typeof raw !== 'string' || !OBJECT_ID.test(raw)) throw postNotFound();
  return raw;
}

/**
 * Bài mà người xem đang thấy được: chưa bị ẩn, tác giả còn xem được, không có Block chiều nào.
 * @returns {Promise<object>} Bài (lean). Không thấy thì ném 404.
 */
// write: thao tác ghi (thích, bình luận). Bài diễn đàn của giải bị ẩn, tạm ngừng hay còn nháp thì không thấy; giải đã hủy
// thì vẫn đọc được nhưng không nhận thích hay bình luận mới (cùng luật với đăng bài vào diễn đàn).
async function findVisiblePost(viewerId, rawId, now, { write = false } = {}) {
  const id = readPostId(rawId);
  const [row] = await Post.aggregate(visiblePostsPipeline({ _id: new mongoose.Types.ObjectId(id), hiddenAt: null }, now, 1));
  if (!row || (await blockedBetween(viewerId, row.authorId))) throw postNotFound();
  if (row.eventId) {
    const status = write ? { $nin: ['DRAFT', 'CANCELLED'] } : { $ne: 'DRAFT' };
    if (!(await Event.exists({ _id: row.eventId, status, 'moderation.state': 'ACTIVE' }))) throw postNotFound();
  }
  return row;
}

const currentLikeCount = async id => (await Post.findById(id).select({ likeCount: 1 }).lean())?.likeCount ?? 0;

/**
 * Thích một bài (PUT /api/posts/:id/like). Cần có hồ sơ cộng đồng như khi đăng bài, vì tắt hồ sơ phải xóa được mọi
 * dấu vết cộng đồng. Thích lại bài đã thích thì không đổi gì (index unique bắt trùng, kể cả hai request song song).
 * Tạo lượt thích và tăng likeCount nằm chung một transaction; bài vừa bị xóa thì $inc không khớp và cả hai cùng hủy.
 * @returns {Promise<{ liked: true, likeCount: number }>}
 */
async function likePost(userId, rawId, { now = new Date() } = {}) {
  await assertEligible(userId, now);
  const post = await findVisiblePost(userId, rawId, now, { write: true });
  try {
    await transaction(async session => {
      await touchProfile(userId, now, session);
      await PostLike.create([{ postId: post._id, userId }], { session });
      const { matchedCount } = await Post.updateOne({ _id: post._id, hiddenAt: null }, { $inc: { likeCount: 1 } }, { session });
      if (!matchedCount) throw postNotFound();
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
  return { liked: true, likeCount: await currentLikeCount(post._id) };
}

/**
 * Bỏ thích (DELETE /api/posts/:id/like). Ai cũng bỏ được lượt thích của chính mình, kể cả khi đã bị khóa hay bài đã
 * bị ẩn. Chưa thích thì không đổi gì; likeCount chỉ giảm khi thật sự xóa được một lượt thích và không bao giờ âm.
 * @returns {Promise<{ liked: false, likeCount: number }>}
 */
async function unlikePost(userId, rawId, { now = new Date() } = {}) {
  const id = readPostId(rawId);
  await transaction(async session => {
    const { deletedCount } = await PostLike.deleteOne({ postId: id, userId }, { session });
    if (deletedCount) await Post.updateOne({ _id: id, likeCount: { $gt: 0 } }, { $inc: { likeCount: -1 } }, { session });
  });
  // Bài không còn thấy được (bị ẩn, có Block…) thì vẫn bỏ thích được nhưng không trả số lượt thích của bài đó.
  const visible = await findVisiblePost(userId, rawId, now).then(() => true, () => false);
  return visible ? { liked: false, likeCount: await currentLikeCount(id) } : { liked: false };
}

/**
 * Xóa bài của chính mình (DELETE /api/posts/:id), kèm mọi lượt thích của bài. Báo cáo về bài giữ nguyên (có bản chụp).
 * Bài của người khác nhận cùng 404 như bài không tồn tại.
 * @returns {Promise<void>}
 */
async function deletePost(userId, rawId) {
  const id = readPostId(rawId);
  await transaction(async session => {
    const deleted = await Post.findOneAndDelete({ _id: id, authorId: userId }, { session });
    if (!deleted) throw postNotFound();
    if (deleted.image?.publicId) await queueImageRemoval([deleted.image.publicId], session);
    await PostLike.deleteMany({ postId: id }, { session });
    await PostComment.deleteMany({ postId: id }, { session });
  });
}

function readText(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > TEXT_MAX) throw httpError(400, `Bài viết cần từ 1 đến ${TEXT_MAX} ký tự.`, errorCodes.POST_INVALID);
  return text;
}

// Ngày giờ Việt Nam dạng 'YYYY-MM-DD': vnDayStart là 0 giờ Việt Nam tính bằng UTC, cộng 7 giờ thì ra đúng ngày lịch.
const vnDay = now => new Date(vnDayStart(now).getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);

/**
 * Lấy một lượt đăng của hôm nay trong transaction đang chạy. Bộ đếm PostDailyCount chỉ tăng khi count < 20; đã đủ 20
 * thì bộ lọc không khớp, upsert tạo tài liệu trùng (userId, day) và index unique từ chối, nên đó là hết lượt. Đếm trong
 * MongoDB chứ không trong RAM, để Render ngủ dậy vẫn đúng; xóa bài không trả lại lượt.
 */
async function takeDailySlot(userId, now, session, { Counter = PostDailyCount, perDay = PER_DAY, what = 'bài' } = {}) {
  try {
    await Counter.updateOne({ userId, day: vnDay(now), count: { $lt: perDay } }, { $inc: { count: 1 } }, { upsert: true, session });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    throw Object.assign(
      httpError(429, `Bạn đã viết ${perDay} ${what} hôm nay. Bạn quay lại vào ngày mai nhé.`, errorCodes.POST_DAILY_LIMIT),
      { retryAfter: secondsToNextDay(now) },
    );
  }
}

// Ghi lên hồ sơ cộng đồng của chính người gọi trong transaction đang chạy (xem CommunityProfile.activeAt). Hồ sơ vừa bị
// tắt thì không khớp tài liệu nào và cả transaction hủy.
async function touchProfile(userId, now, session) {
  const { matchedCount } = await CommunityProfile.updateOne({ userId }, { $set: { activeAt: now } }, { session });
  if (!matchedCount) throw httpError(403, SELF_ERRORS.PROFILE[1], SELF_ERRORS.PROFILE[0]);
}

/**
 * Một bài như người xem thấy.
 * @returns {{ id: string, text: string, createdAt: Date, likeCount: number, likedByMe: boolean, mine: boolean, author: object }}
 */
function presentPost({ post, user, profile, viewerId, liked }) {
  const imageUrl = postImageUrl(post.image);
  return {
    ...(imageUrl ? { imageUrl } : {}),
    id: String(post._id),
    text: post.text,
    createdAt: post.createdAt,
    likeCount: post.likeCount ?? 0,
    commentCount: post.commentCount ?? 0,
    likedByMe: Boolean(liked),
    mine: String(post.authorId) === String(viewerId),
    author: { handle: profile.handle, displayName: user.fullName, avatarTheme: user.avatarTheme ?? 'forest', avatarUrl: avatarUrlOf(user.avatar) },
  };
}

/**
 * Đăng một bài (POST /api/posts).
 * @returns {Promise<{ post: object }>}
 */
async function createPost(userId, body, { now = new Date() } = {}) {
  const text = readText(body?.text);
  const eventId = body?.eventId === undefined || body?.eventId === null ? null : readEventId(body.eventId);
  const eligible = await assertEligible(userId, now);
  if (eventId) await assertForumOpen(eventId);
  const image = await uploadContentImage(body?.imageData, 'posts');
  const post = await transaction(async session => {
    await touchProfile(userId, now, session);
    await takeDailySlot(userId, now, session);
    await attachImage(image, session);
    const [created] = await Post.create([{ authorId: userId, text, eventId, ...(image ? { image } : {}) }], { session });
    return created;
  });
  const shown = presentPost({ post, user: eligible.user, profile: eligible.profile, viewerId: userId, liked: false });
  if (!eventId) return { post: shown };
  return { post: { ...shown, registered: Boolean(await Registration.exists({ eventId, userId, status: { $in: HOLDING } })) } };
}

/**
 * Pipeline lấy bài xem được, mới nhất trước. $match đầu tiên và $sort đi theo index của Post; các bước nối và lọc tác
 * giả chạy lần lượt trên từng bài cho tới khi đủ `limit`, không nạp cả collection.
 */
function visiblePostsPipeline(match, now, limit) {
  return [
    { $match: match },
    { $sort: { createdAt: -1, _id: -1 } },
    { $lookup: { from: User.collection.name, localField: 'authorId', foreignField: '_id', as: 'user', pipeline: [{ $project: { fullName: 1, avatarTheme: 1, avatar: 1, status: 1 } }] } },
    { $lookup: { from: RunnerProfile.collection.name, localField: 'authorId', foreignField: 'userId', as: 'runner', pipeline: [{ $project: { dob: 1 } }] } },
    { $lookup: { from: CommunityProfile.collection.name, localField: 'authorId', foreignField: 'userId', as: 'profile', pipeline: [{ $project: { handle: 1 } }] } },
    { $set: { user: { $first: '$user' }, runner: { $first: '$runner' }, profile: { $first: '$profile' } } },
    { $match: { ...visibleOwnerMatch(now), 'profile.handle': { $type: 'string' } } },
    { $limit: limit },
  ];
}

// decorate (tùy chọn): nhận các bài của trang, trả hàm thêm trường cho từng bài (ví dụ "registered" của diễn đàn).
async function listPage(viewerId, match, rawCursor, now, decorate) {
  const cursor = decodeCursor(rawCursor);
  const rows = await Post.aggregate(visiblePostsPipeline({ ...match, ...cursorFilter(cursor) }, now, PAGE_SIZE + 1));
  const shown = rows.slice(0, PAGE_SIZE);
  const [likes, extra] = await Promise.all([
    shown.length ? PostLike.find({ userId: viewerId, postId: { $in: shown.map(row => row._id) } }).select({ postId: 1 }).lean() : [],
    decorate ? decorate(shown) : () => ({}),
  ]);
  const liked = new Set(likes.map(like => String(like.postId)));
  return {
    posts: shown.map(row => ({ ...presentPost({ post: row, user: row.user, profile: row.profile, viewerId, liked: liked.has(String(row._id)) }), ...extra(row) })),
    nextCursor: rows.length > PAGE_SIZE ? encodeCursor(shown[shown.length - 1]) : null,
  };
}

function readEventId(raw) {
  if (typeof raw !== 'string' || !OBJECT_ID.test(raw)) throw httpError(400, 'Giải không hợp lệ.', errorCodes.POST_INVALID);
  return new mongoose.Types.ObjectId(raw);
}

// Vé còn giữ: đã chuyển nhượng (TRANSFERRED) hay đã hủy thì không còn là người của giải đó.
const HOLDING = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED', 'PENDING_TRANSFER'];

// Diễn đàn chỉ nhận bài khi giải đang công bố: không nháp, không bị hủy, không bị Super Admin ẩn hay tạm ngừng.
async function assertForumOpen(eventId) {
  const open = await Event.exists({ _id: eventId, status: { $nin: ['DRAFT', 'CANCELLED'] }, 'moderation.state': 'ACTIVE' });
  if (!open) throw httpError(404, 'Không tìm thấy giải, hoặc giải không còn nhận thảo luận.', errorCodes.POST_NOT_FOUND);
}

/**
 * Diễn đàn của một giải (GET /api/posts?eventId=, P27): bài gắn giải đó, bỏ người có Block với người xem. Mỗi bài có
 * `registered`: tác giả đang có vé (chưa hủy) của giải này.
 * @returns {Promise<{ posts: object[], nextCursor: string | null }>}
 */
async function listForum(viewerId, rawEventId, { cursor, now = new Date() } = {}) {
  const eventId = readEventId(rawEventId);
  const readable = await Event.exists({ _id: eventId, status: { $ne: 'DRAFT' }, 'moderation.state': 'ACTIVE' });
  if (!readable) throw httpError(404, 'Không tìm thấy giải.', errorCodes.POST_NOT_FOUND);
  const hidden = await blockedWith(viewerId);
  const match = { eventId, hiddenAt: null, ...(hidden.length ? { authorId: { $nin: hidden } } : {}) };
  return listPage(viewerId, match, cursor, now, async rows => {
    const holders = rows.length
      ? await Registration.find({ eventId, userId: { $in: rows.map(row => row.authorId) }, status: { $in: HOLDING } }).distinct('userId')
      : [];
    const registered = new Set(holders.map(String));
    return row => ({ registered: registered.has(String(row.authorId)) });
  });
}

/**
 * Bảng tin chung (GET /api/posts): bài không gắn giải, bỏ người có Block với người xem.
 * @returns {Promise<{ posts: object[], nextCursor: string | null }>}
 */
async function listFeed(viewerId, { cursor, authors, now = new Date() } = {}) {
  const hidden = await blockedWith(viewerId);
  // authors: chỉ lấy bài của những người này (bảng tin "Đang theo dõi", P27); không có là bảng tin chung.
  const author = { ...(authors ? { $in: authors } : {}), ...(hidden.length ? { $nin: hidden } : {}) };
  const match = { hiddenAt: null, eventId: null, ...(Object.keys(author).length ? { authorId: author } : {}) };
  return listPage(viewerId, match, cursor, now);
}

/**
 * Bài trên một hồ sơ (GET /api/posts/by/:handle). Không xem được hồ sơ thì trả cùng 404 như trang hồ sơ.
 * @returns {Promise<{ posts: object[], nextCursor: string | null }>}
 */
async function listByHandle(viewerId, rawHandle, { cursor, now = new Date() } = {}) {
  const handle = String(rawHandle).toLowerCase();
  if (!HANDLE_PATTERN.test(handle)) throw profileNotFound();
  const profile = await CommunityProfile.findOne({ handle }).select({ userId: 1 }).lean();
  if (!profile || !(await canSeeProfile(viewerId, profile, { now }))) throw profileNotFound();
  return listPage(viewerId, { authorId: profile.userId, hiddenAt: null, eventId: null }, cursor, now);
}

module.exports = {
  PAGE_SIZE, PER_DAY, postEligible, createPost, listFeed, listByHandle, likePost, unlikePost, deletePost, presentPost, visiblePostsPipeline,
  listForum, findVisiblePost, assertEligible, touchProfile, takeDailySlot, readPostId, postNotFound,
};
