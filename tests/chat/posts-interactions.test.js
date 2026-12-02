// Thích, bỏ thích, xóa bài và dọn dữ liệu khi tắt hồ sơ (P20, task 5 và 8). likeCount phải luôn bằng số lượt thích
// thật: bấm hai lần không tính đôi, bỏ thích không làm âm, xóa bài hay tắt hồ sơ không để lại lượt thích mồ côi.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-posts-interactions-test-secret';

const { app } = require('../../src/backend/server');
const Block = require('../../src/backend/models/Block');
const Post = require('../../src/backend/models/Post');
const PostLike = require('../../src/backend/models/PostLike');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_interactions' });
const { request } = harness;
const { member } = createChatFixtures(harness);

before(harness.start);
after(harness.stop);

const like = (as, id) => request(`/posts/${id}/like`, { method: 'PUT', as });
const unlike = (as, id) => request(`/posts/${id}/like`, { method: 'DELETE', as });
const remove = (as, id) => request(`/posts/${id}`, { method: 'DELETE', as });
const newPost = async (who, extra = {}) => String((await Post.create({ authorId: who.id, text: 'Chạy dài cuối tuần', ...extra }))._id);
const likeCountOf = async id => (await Post.findById(id).lean())?.likeCount;
const itemIn = async (as, handle, id) => (await request(`/posts/by/${handle}`, { as })).body.posts.find(p => p.id === id);

test('bấm thích hai lần cùng lúc chỉ tính một; người thích thấy likedByMe, người khác thì không', async () => {
  const author = await member();
  const liker = await member();
  const other = await member();
  const id = await newPost(author);
  const [a, b] = await Promise.all([like(liker, id), like(liker, id)]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.deepEqual(b.body, { liked: true, likeCount: 1 });
  assert.equal(await likeCountOf(id), 1);
  assert.equal(await PostLike.countDocuments({ postId: id }), 1);
  assert.equal((await itemIn(liker, author.handle, id)).likedByMe, true);
  const seenByOther = await itemIn(other, author.handle, id);
  assert.equal(seenByOther.likedByMe, false);
  assert.equal(seenByOther.likeCount, 1);
});

test('bỏ thích đưa likeCount về 0; bỏ thích thêm lần nữa không làm âm', async () => {
  const author = await member();
  const liker = await member();
  const id = await newPost(author);
  await like(liker, id);
  assert.deepEqual((await unlike(liker, id)).body, { liked: false, likeCount: 0 });
  const again = await unlike(liker, id);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, { liked: false, likeCount: 0 });
  assert.equal(await likeCountOf(id), 0);
});

test('không thích được bài bị ẩn, bài của người có Block, hay id sai: cùng 404 POST_NOT_FOUND', async () => {
  const author = await member();
  const liker = await member();
  const blocker = await member();
  await Block.create({ blockerId: blocker.id, blockedId: liker.id });
  const targets = [await newPost(author, { hiddenAt: new Date() }), await newPost(blocker), 'abc', '64b000000000000000000000'];
  for (const id of targets) {
    const { status, body } = await like(liker, id);
    assert.equal(status, 404, id);
    assert.equal(body.code, 'POST_NOT_FOUND');
  }
  assert.equal(await PostLike.countDocuments({ userId: liker.id }), 0);
});

test('chưa có hồ sơ cộng đồng thì không thích được', async () => {
  const author = await member();
  const noProfile = await member({ profile: false });
  const { status, body } = await like(noProfile, await newPost(author));
  assert.equal(status, 403);
  assert.equal(body.code, 'POST_PROFILE_REQUIRED');
});

test('chỉ tác giả xóa được bài; xóa bài thì xóa luôn lượt thích; xóa lần hai trả 404', async () => {
  const author = await member();
  const stranger = await member();
  const id = await newPost(author);
  await like(stranger, id);
  const denied = await remove(stranger, id);
  assert.equal(denied.status, 404);
  assert.equal(denied.body.code, 'POST_NOT_FOUND');
  assert.ok(await Post.exists({ _id: id }));

  assert.equal((await remove(author, id)).status, 204);
  assert.equal(await Post.exists({ _id: id }), null);
  assert.equal(await PostLike.countDocuments({ postId: id }), 0);
  assert.equal((await remove(author, id)).status, 404);
});

test('tắt hồ sơ cộng đồng xóa hẳn bài, lượt thích trên bài đó, và lượt thích người đó đặt cho bài người khác', async () => {
  const leaving = await member();
  const friend = await member();
  const mine = await newPost(leaving);
  const friends = await newPost(friend);
  await like(friend, mine);
  await like(leaving, friends);
  await like(friend, friends);
  assert.equal(await likeCountOf(friends), 2);

  assert.equal((await request('/community/me', { method: 'DELETE', as: leaving })).status, 204);
  assert.equal(await Post.countDocuments({ authorId: leaving.id }), 0);
  assert.equal(await PostLike.countDocuments({ postId: mine }), 0);
  assert.equal(await PostLike.countDocuments({ userId: leaving.id }), 0);
  assert.equal(await likeCountOf(friends), 1);
});
