// Ba model của bài đăng cộng đồng (P20, task 1): Post giữ chữ 1–500 ký tự; PostLike và PostReport dựa vào index unique
// để bấm thích hay báo cáo hai lần (kể cả song song) chỉ còn một dòng. Chạy trên MongoDB trong bộ nhớ.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-posts-models-test-secret';

const { app } = require('../../src/backend/server');
const Post = require('../../src/backend/models/Post');
const PostLike = require('../../src/backend/models/PostLike');
const PostReport = require('../../src/backend/models/PostReport');
const { createBackendHarness } = require('../helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_models' });

before(harness.start);
after(harness.stop);

const userId = () => new mongoose.Types.ObjectId();

test('bài rỗng, toàn khoảng trắng hay dài hơn 500 ký tự bị từ chối; 500 ký tự thì lưu được', async () => {
  for (const text of ['', '   ', 'a'.repeat(501)]) {
    await assert.rejects(Post.create({ authorId: userId(), text }), mongoose.Error.ValidationError, JSON.stringify(text.slice(0, 10)));
  }
  const saved = await Post.create({ authorId: userId(), text: `  ${'a'.repeat(500)}  ` });
  assert.equal(saved.text.length, 500);
  assert.equal(saved.likeCount, 0);
  assert.equal(saved.hiddenAt, null);
});

test('một người thích cùng một bài hai lần cùng lúc thì chỉ có một lượt thích', async () => {
  const post = await Post.create({ authorId: userId(), text: 'Chạy 10 km sáng nay' });
  const liker = userId();
  const results = await Promise.allSettled([
    PostLike.create({ postId: post._id, userId: liker }),
    PostLike.create({ postId: post._id, userId: liker }),
  ]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 11000);
  assert.equal(await PostLike.countDocuments({ postId: post._id }), 1);
});

test('một người báo cáo cùng một bài hai lần thì chỉ có một báo cáo; lý do phải nằm trong danh sách', async () => {
  const post = await Post.create({ authorId: userId(), text: 'Bán vé giá rẻ, chuyển khoản trước' });
  const reporterId = userId();
  const base = { reporterId, postId: post._id, reportedUserId: post.authorId, snapshot: { text: post.text, postedAt: post.createdAt }, reason: 'SCAM' };
  await PostReport.create(base);
  await assert.rejects(PostReport.create(base), error => error.code === 11000);
  await assert.rejects(PostReport.create({ ...base, reporterId: userId(), reason: 'KHONG_CO' }), mongoose.Error.ValidationError);
  const saved = await PostReport.findOne({ reporterId }).lean();
  assert.equal(saved.status, 'OPEN');
  assert.ok(saved.expiresAt > new Date(Date.now() + 360 * 24 * 60 * 60 * 1000), 'báo cáo tự xóa sau khoảng 12 tháng');
});

test('gỡ index unique cũ { reporterId, postId } của báo cáo bài; gọi lại không làm gì', async () => {
  await PostReport.collection.createIndex({ reporterId: 1, postId: 1 }, { unique: true });
  assert.equal(await PostReport.dropLegacyIndexes(), true);
  assert.equal(await PostReport.dropLegacyIndexes(), false);
  const names = (await PostReport.collection.indexes()).map(index => index.name);
  assert.ok(!names.includes('reporterId_1_postId_1') && names.includes('reporter_target_unique'), names.join());
});

test('bảng tin đọc theo index, không quét cả collection', async () => {
  const indexes = await Post.collection.indexes();
  const keys = indexes.map(index => JSON.stringify(index.key));
  assert.ok(keys.includes(JSON.stringify({ createdAt: -1, _id: -1 })), keys.join());
  assert.ok(keys.includes(JSON.stringify({ authorId: 1, createdAt: -1, _id: -1 })), keys.join());
});
