// Theo dõi người chạy và bảng tin "Đang theo dõi" (P27, task 3–4). Theo dõi cần có hồ sơ cộng đồng như đăng bài, chỉ
// theo dõi được hồ sơ mình đang xem được, tối đa 500 người; bảng tin "Đang theo dõi" vẫn bỏ người có Block; tắt hồ sơ thì
// xóa mọi quan hệ theo dõi của người đó.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-posts-follows-test-secret';

const { app } = require('../../src/backend/server');
const Block = require('../../src/backend/models/Block');
const Post = require('../../src/backend/models/Post');
const Follow = require('../../src/backend/models/Follow');
const { visiblePostsPipeline } = require('../../src/backend/services/postService');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_follows' });
const { request } = harness;
const { member } = createChatFixtures(harness);

before(harness.start);
after(harness.stop);

const follow = (as, handle) => request(`/posts/follows/${handle}`, { method: 'PUT', as });
const unfollow = (as, handle) => request(`/posts/follows/${handle}`, { method: 'DELETE', as });
const state = (as, handle) => request(`/posts/follows/${handle}`, { as });
const followingFeed = as => request('/posts?feed=following', { as });
const newPost = async (who, text) => String((await Post.create({ authorId: who.id, text }))._id);

test('theo dõi, xem trạng thái, theo dõi lại không nhân đôi, bỏ theo dõi', async () => {
  const fan = await member();
  const star = await member();
  const first = await follow(fan, star.handle);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(first.body, { following: true, followers: 1, followingCount: 0 });
  assert.deepEqual((await follow(fan, star.handle)).body, { following: true, followers: 1, followingCount: 0 });
  assert.equal(await Follow.countDocuments({ followeeId: star.id }), 1);
  assert.deepEqual((await state(star, star.handle)).body, { following: false, followers: 1, followingCount: 0 });
  assert.deepEqual((await state(fan, fan.handle)).body, { following: false, followers: 0, followingCount: 1 });
  assert.deepEqual((await unfollow(fan, star.handle)).body, { following: false, followers: 0, followingCount: 0 });
});

test('không tự theo dõi mình; chưa có hồ sơ thì không theo dõi được; hồ sơ không thấy được thì 404', async () => {
  const fan = await member();
  const self = await follow(fan, fan.handle);
  assert.equal(self.status, 400);
  assert.equal(self.body.code, 'POST_INVALID');
  const star = await member();
  assert.equal((await follow(await member({ profile: false }), star.handle)).body.code, 'POST_PROFILE_REQUIRED');
  const blocker = await member();
  await Block.create({ blockerId: blocker.id, blockedId: fan.id });
  for (const handle of [blocker.handle, 'khong-co-ai']) {
    const { status, body } = await follow(fan, handle);
    assert.equal(status, 404, handle);
    assert.equal(body.code, 'COMMUNITY_NOT_FOUND');
  }
});

test('theo dõi tối đa 500 người', async () => {
  const fan = await member();
  const star = await member();
  await Follow.insertMany(Array.from({ length: 500 }, () => ({ followerId: fan.id, followeeId: new mongoose.Types.ObjectId() })));
  const { status, body } = await follow(fan, star.handle);
  assert.equal(status, 400);
  assert.equal(body.code, 'POST_FOLLOW_LIMIT');
});

test('bảng tin "Đang theo dõi" chỉ có bài của người mình theo dõi, vẫn bỏ người có Block', async () => {
  const fan = await member();
  const followed = await member();
  const other = await member();
  const blockedFollowed = await member();
  const mine = await newPost(followed, 'Bài của người mình theo dõi');
  const notMine = await newPost(other, 'Bài của người khác');
  const blockedPost = await newPost(blockedFollowed, 'Bài của người mình theo dõi rồi chặn');
  await follow(fan, followed.handle);
  await follow(fan, blockedFollowed.handle);
  await Block.create({ blockerId: fan.id, blockedId: blockedFollowed.id });
  const ids = (await followingFeed(fan)).body.posts.map(p => p.id);
  assert.ok(ids.includes(mine));
  assert.ok(!ids.includes(notMine) && !ids.includes(blockedPost), ids.join());
  assert.deepEqual((await followingFeed(other)).body.posts, []);
  assert.equal((await request('/posts?feed=la', { as: fan })).status, 400);
});

test('truy vấn bảng tin "Đang theo dõi" đi theo index', async () => {
  const ids = Array.from({ length: 3 }, () => new mongoose.Types.ObjectId());
  const plan = JSON.stringify(await Post.aggregate(visiblePostsPipeline({ authorId: { $in: ids }, hiddenAt: null, eventId: null }, new Date(), 21)).explain());
  assert.ok(!plan.includes('COLLSCAN'), plan.slice(0, 300));
});

test('tắt hồ sơ cộng đồng xóa mọi quan hệ theo dõi của người đó, cả hai chiều', async () => {
  const leaving = await member();
  const friend = await member();
  await follow(leaving, friend.handle);
  await follow(friend, leaving.handle);
  await request('/community/me', { method: 'DELETE', as: leaving });
  assert.equal(await Follow.countDocuments({ $or: [{ followerId: leaving.id }, { followeeId: leaving.id }] }), 0);
});
