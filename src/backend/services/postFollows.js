// Theo dõi người chạy (P27). Theo dõi cần đạt postEligible (có hồ sơ cộng đồng, đủ 16 tuổi, chưa bị khóa) và chỉ theo dõi
// được hồ sơ mình đang xem được (canSeeProfile: không có Block, chủ hồ sơ ACTIVE và đủ tuổi). Tối đa 500 người, để bảng
// tin "Đang theo dõi" luôn là một truy vấn $in có kích thước giới hạn. Số người theo dõi đếm thẳng trên Follow (có index),
// không giữ bộ đếm riêng nên không bao giờ lệch.
const CommunityProfile = require('../models/CommunityProfile');
const Follow = require('../models/Follow');
const { HANDLE_PATTERN } = require('../models/CommunityProfile');
const { canSeeProfile } = require('./communityService');
const { assertEligible, touchProfile } = require('./postService');
const transaction = require('./transaction');
const { httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

const MAX_FOLLOWING = 500;
const notFound = () => httpError(404, 'Không tìm thấy hồ sơ.', errorCodes.COMMUNITY_NOT_FOUND);

async function visibleProfile(viewerId, rawHandle, now) {
  const handle = String(rawHandle).toLowerCase();
  if (!HANDLE_PATTERN.test(handle)) throw notFound();
  const profile = await CommunityProfile.findOne({ handle }).select({ userId: 1 }).lean();
  if (!profile || !(await canSeeProfile(viewerId, profile, { now }))) throw notFound();
  return profile;
}

async function summary(viewerId, ownerId) {
  const [following, followers, followingCount] = await Promise.all([
    Follow.exists({ followerId: viewerId, followeeId: ownerId }),
    Follow.countDocuments({ followeeId: ownerId }),
    Follow.countDocuments({ followerId: ownerId }),
  ]);
  return { following: Boolean(following), followers, followingCount };
}

/**
 * Trạng thái theo dõi của một hồ sơ (GET /api/posts/follows/:handle): người xem có đang theo dõi không, hồ sơ có bao
 * nhiêu người theo dõi và đang theo dõi bao nhiêu người.
 * @returns {Promise<{ following: boolean, followers: number, followingCount: number }>}
 */
async function followState(viewerId, rawHandle, { now = new Date() } = {}) {
  const profile = await visibleProfile(viewerId, rawHandle, now);
  return summary(viewerId, profile.userId);
}

/**
 * Theo dõi (PUT /api/posts/follows/:handle). Theo dõi lại thì không đổi gì.
 * @returns {Promise<{ following: true, followers: number, followingCount: number }>}
 */
async function follow(viewerId, rawHandle, { now = new Date() } = {}) {
  await assertEligible(viewerId, now);
  const profile = await visibleProfile(viewerId, rawHandle, now);
  if (String(profile.userId) === String(viewerId)) throw httpError(400, 'Bạn không tự theo dõi mình được.', errorCodes.POST_INVALID);
  if (!(await Follow.exists({ followerId: viewerId, followeeId: profile.userId }))) {
    try {
      // Ghi lên hồ sơ của người theo dõi trước trong cùng transaction: tắt hồ sơ cùng lúc không để sót quan hệ theo dõi,
      // và các lệnh theo dõi song song của cùng một người đụng nhau ở tài liệu hồ sơ nên chạy lần lượt, nhờ vậy phép đếm
      // ngay sau đó luôn thấy đủ các quan hệ vừa tạo và trần 500 không bị vượt.
      await transaction(async session => {
        await touchProfile(viewerId, now, session);
        if ((await Follow.countDocuments({ followerId: viewerId }).session(session)) >= MAX_FOLLOWING) {
          throw httpError(400, `Bạn đang theo dõi tối đa ${MAX_FOLLOWING} người. Bỏ theo dõi bớt rồi thử lại nhé.`, errorCodes.POST_FOLLOW_LIMIT);
        }
        const { matchedCount } = await CommunityProfile.updateOne({ userId: profile.userId }, { $set: { followedAt: now } }, { session });
        if (!matchedCount) throw notFound();
        await Follow.create([{ followerId: viewerId, followeeId: profile.userId }], { session });
      });
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
  return summary(viewerId, profile.userId);
}

/**
 * Bỏ theo dõi (DELETE /api/posts/follows/:handle). Ai cũng bỏ được, kể cả khi đã bị khóa hay đã tắt hồ sơ.
 * @returns {Promise<{ following: false, followers: number, followingCount: number }>}
 */
async function unfollow(viewerId, rawHandle) {
  // Không cần xem được hồ sơ: người kia đã chặn mình hay tài khoản bị khóa thì vẫn phải gỡ được suất theo dõi.
  const handle = String(rawHandle).toLowerCase();
  const profile = HANDLE_PATTERN.test(handle) ? await CommunityProfile.findOne({ handle }).select({ userId: 1 }).lean() : null;
  if (!profile) throw notFound();
  await Follow.deleteOne({ followerId: viewerId, followeeId: profile.userId });
  // Chỉ trả số đếm khi còn xem được hồ sơ; không thì 200 giống nhau, không lộ số liệu của người đã chặn mình.
  return (await canSeeProfile(viewerId, profile)) ? summary(viewerId, profile.userId) : { following: false };
}

/**
 * Những người viewer đang theo dõi, cho bảng tin "Đang theo dõi".
 * @returns {Promise<Array<unknown>>} userId.
 */
async function followeesOf(viewerId) {
  const rows = await Follow.find({ followerId: viewerId }).select({ followeeId: 1 }).limit(MAX_FOLLOWING).lean();
  return rows.map(row => row.followeeId);
}

module.exports = { MAX_FOLLOWING, followState, follow, unfollow, followeesOf };
