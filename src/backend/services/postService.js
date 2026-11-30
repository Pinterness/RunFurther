// Luật của bài đăng cộng đồng (P20). Ba nguyên tắc:
//   1. Ai được đăng (postEligible): tài khoản ACTIVE, đủ 16 tuổi, chưa bị khóa, có hồ sơ cộng đồng. Khóa đăng bài và
//      khóa nhắn tin là cùng một cờ ChatMember.lockedAt: Super Admin khóa một lần là chặn cả hai. Không cần bật nhắn tin.
//   2. Ai thấy bài của ai: tác giả phải còn xem được như hồ sơ (ACTIVE, đủ 16 tuổi, còn hồ sơ), giữa người xem và tác
//      giả không có Block chiều nào, bài chưa bị Super Admin ẩn. Lọc ngay trong truy vấn, nên trang nào cũng đủ 20 bài
//      nếu còn.
//   3. Phản hồi chỉ dựng từ danh sách trắng ở presentPost: không có authorId, email hay id người dùng nào.
const User = require('../models/User');
const RunnerProfile = require('../models/RunnerProfile');
const CommunityProfile = require('../models/CommunityProfile');
const ChatMember = require('../models/ChatMember');
const Post = require('../models/Post');
const PostLike = require('../models/PostLike');
const { TEXT_MAX } = require('../models/Post');
const { HANDLE_PATTERN } = require('../models/CommunityProfile');
const { MIN_AGE, canSeeProfile, blockedWith, visibleOwnerMatch } = require('./communityService');
const { vnDayStart } = require('./chatLimits');
const { encodeCursor, decodeCursor, cursorFilter } = require('./postCursor');
const { isAtLeastAge } = require('../lib/age');
const { httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

const PAGE_SIZE = 20;
const PER_DAY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

const SELF_ERRORS = {
  INACTIVE: [errorCodes.POST_LOCKED, 'Tài khoản của bạn hiện không đăng bài được.'],
  AGE: [errorCodes.POST_AGE_REQUIRED, 'Bạn cần đủ 16 tuổi và có ngày sinh trong hồ sơ người chạy để đăng bài.'],
  LOCKED: [errorCodes.POST_LOCKED, 'Quyền đăng bài và nhắn tin của bạn đang bị khóa.'],
  PROFILE: [errorCodes.POST_PROFILE_REQUIRED, 'Bạn cần bật hồ sơ cộng đồng trong tab Cộng đồng trước khi đăng bài.'],
};

const profileNotFound = () => httpError(404, 'Không tìm thấy hồ sơ.', errorCodes.COMMUNITY_NOT_FOUND);

/**
 * Người này có đăng bài được không, và nếu không thì vì sao. LOCKED đứng trước PROFILE, để người bị khóa tắt hồ sơ vẫn
 * thấy mình đang bị khóa (tắt hồ sơ không phải cách né khóa).
 * @param {string} userId
 * @param {{ now?: Date }} [options]
 * @returns {Promise<{ ok: true, user: object, profile: object } | { ok: false, reason: string }>}
 */
async function postEligible(userId, { now = new Date() } = {}) {
  const [user, runner, member, profile] = await Promise.all([
    User.findById(userId).select({ status: 1, fullName: 1, avatarTheme: 1 }).lean(),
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

function readText(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > TEXT_MAX) throw httpError(400, `Bài viết cần từ 1 đến ${TEXT_MAX} ký tự.`, errorCodes.POST_INVALID);
  return text;
}

// Đếm trên chính các bài đã lưu (index { authorId, createdAt }), không đếm trong RAM, để Render ngủ dậy vẫn đúng.
async function assertDailyQuota(userId, now) {
  const dayStart = vnDayStart(now);
  const today = await Post.countDocuments({ authorId: userId, createdAt: { $gte: dayStart } });
  if (today < PER_DAY) return;
  const retryAfter = Math.max(1, Math.ceil((dayStart.getTime() + DAY_MS - now.getTime()) / 1000));
  throw Object.assign(httpError(429, `Bạn đã đăng ${PER_DAY} bài hôm nay. Bạn quay lại vào ngày mai nhé.`, errorCodes.POST_DAILY_LIMIT), { retryAfter });
}

/**
 * Một bài như người xem thấy.
 * @returns {{ id: string, text: string, createdAt: Date, likeCount: number, likedByMe: boolean, mine: boolean, author: object }}
 */
function presentPost({ post, user, profile, viewerId, liked }) {
  return {
    id: String(post._id),
    text: post.text,
    createdAt: post.createdAt,
    likeCount: post.likeCount ?? 0,
    likedByMe: Boolean(liked),
    mine: String(post.authorId) === String(viewerId),
    author: { handle: profile.handle, displayName: user.fullName, avatarTheme: user.avatarTheme ?? 'forest' },
  };
}

/**
 * Đăng một bài (POST /api/posts).
 * @returns {Promise<{ post: object }>}
 */
async function createPost(userId, body, { now = new Date() } = {}) {
  const text = readText(body?.text);
  const eligible = await postEligible(userId, { now });
  if (!eligible.ok) {
    const [code, message] = SELF_ERRORS[eligible.reason];
    throw httpError(403, message, code);
  }
  await assertDailyQuota(userId, now);
  const post = await Post.create({ authorId: userId, text });
  return { post: presentPost({ post, user: eligible.user, profile: eligible.profile, viewerId: userId, liked: false }) };
}

/**
 * Pipeline lấy bài xem được, mới nhất trước. $match đầu tiên và $sort đi theo index của Post; các bước nối và lọc tác
 * giả chạy lần lượt trên từng bài cho tới khi đủ `limit`, không nạp cả collection.
 */
function visiblePostsPipeline(match, now, limit) {
  return [
    { $match: match },
    { $sort: { createdAt: -1, _id: -1 } },
    { $lookup: { from: User.collection.name, localField: 'authorId', foreignField: '_id', as: 'user', pipeline: [{ $project: { fullName: 1, avatarTheme: 1, status: 1 } }] } },
    { $lookup: { from: RunnerProfile.collection.name, localField: 'authorId', foreignField: 'userId', as: 'runner', pipeline: [{ $project: { dob: 1 } }] } },
    { $lookup: { from: CommunityProfile.collection.name, localField: 'authorId', foreignField: 'userId', as: 'profile', pipeline: [{ $project: { handle: 1 } }] } },
    { $set: { user: { $first: '$user' }, runner: { $first: '$runner' }, profile: { $first: '$profile' } } },
    { $match: { ...visibleOwnerMatch(now), 'profile.handle': { $type: 'string' } } },
    { $limit: limit },
  ];
}

async function listPage(viewerId, match, rawCursor, now) {
  const cursor = decodeCursor(rawCursor);
  const rows = await Post.aggregate(visiblePostsPipeline({ ...match, ...cursorFilter(cursor) }, now, PAGE_SIZE + 1));
  const shown = rows.slice(0, PAGE_SIZE);
  const likes = shown.length
    ? await PostLike.find({ userId: viewerId, postId: { $in: shown.map(row => row._id) } }).select({ postId: 1 }).lean()
    : [];
  const liked = new Set(likes.map(like => String(like.postId)));
  return {
    posts: shown.map(row => presentPost({ post: row, user: row.user, profile: row.profile, viewerId, liked: liked.has(String(row._id)) })),
    nextCursor: rows.length > PAGE_SIZE ? encodeCursor(shown[shown.length - 1]) : null,
  };
}

/**
 * Bảng tin chung (GET /api/posts): bài không gắn giải, bỏ người có Block với người xem.
 * @returns {Promise<{ posts: object[], nextCursor: string | null }>}
 */
async function listFeed(viewerId, { cursor, now = new Date() } = {}) {
  const hidden = await blockedWith(viewerId);
  const match = { hiddenAt: null, eventId: null, ...(hidden.length ? { authorId: { $nin: hidden } } : {}) };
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

module.exports = { PAGE_SIZE, PER_DAY, postEligible, createPost, listFeed, listByHandle, presentPost, visiblePostsPipeline };
