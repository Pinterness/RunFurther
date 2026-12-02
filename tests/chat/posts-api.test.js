// API bài đăng cộng đồng (P20): ai được đăng, ai thấy bài của ai, phân trang bằng cursor. Bài chỉ hiện với người đã
// đăng nhập, tác giả phải có hồ sơ cộng đồng, còn ACTIVE, đủ 16 tuổi, và giữa hai người không có Block chiều nào.
// Chạy trên MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-posts-api-test-secret';

const { app } = require('../../src/backend/server');
const User = require('../../src/backend/models/User');
const RunnerProfile = require('../../src/backend/models/RunnerProfile');
const Block = require('../../src/backend/models/Block');
const Post = require('../../src/backend/models/Post');
const CommunityProfile = require('../../src/backend/models/CommunityProfile');
const { visiblePostsPipeline } = require('../../src/backend/services/postService');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');
const { yearsAgo } = require('../helpers/dates');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_api' });
const { request, baseUrl } = harness;
const { member } = createChatFixtures(harness);

before(harness.start);
after(harness.stop);

const post = (as, text) => request('/posts', { method: 'POST', as, body: { text } });
const feed = (as, cursor) => request('/posts' + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''), { as });
const byHandle = (as, handle, cursor) => request(`/posts/by/${handle}` + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''), { as });
const idsOf = body => body.posts.map(item => item.id);

// Đi hết mọi trang của một danh sách, trả toàn bộ id theo thứ tự đã nhận.
async function walk(load) {
  const ids = [];
  let cursor;
  for (let page = 0; page < 20; page += 1) {
    const { status, body } = await load(cursor);
    assert.equal(status, 200, JSON.stringify(body));
    ids.push(...idsOf(body));
    if (!body.nextCursor) return ids;
    cursor = body.nextCursor;
  }
  throw new Error('Danh sách không dừng sau 20 trang');
}

test('người có hồ sơ cộng đồng đăng được bài, không cần bật nhắn tin; phản hồi không lộ id hay email', async () => {
  const author = await member({ consent: false, fullName: 'Lan Chạy Sáng' });
  const { status, body } = await post(author, '  Sáng nay chạy 10 km quanh hồ Tây  ');
  assert.equal(status, 201, JSON.stringify(body));
  assert.deepEqual(Object.keys(body.post).sort(), ['author', 'commentCount', 'createdAt', 'id', 'likeCount', 'likedByMe', 'mine', 'text']);
  assert.equal(body.post.text, 'Sáng nay chạy 10 km quanh hồ Tây');
  assert.equal(body.post.likeCount, 0);
  assert.equal(body.post.likedByMe, false);
  assert.equal(body.post.mine, true);
  assert.deepEqual(body.post.author, { handle: author.handle, displayName: 'Lan Chạy Sáng', avatarTheme: 'forest', avatarUrl: null });
  const json = JSON.stringify(body);
  assert.ok(!json.includes(author.id) && !json.includes(author.email), json);
});

test('chưa đăng nhập thì mọi route bài đăng trả 401', async () => {
  assert.equal((await request('/posts')).status, 401);
  assert.equal((await request('/posts', { method: 'POST', body: { text: 'xin chào' } })).status, 401);
});

test('chưa có hồ sơ, dưới 16 tuổi hay đang bị khóa thì không đăng được, mỗi trường hợp một mã lỗi', async () => {
  const cases = [
    [await member({ profile: false }), 'POST_PROFILE_REQUIRED'],
    [await member({ dob: yearsAgo(15) }), 'POST_AGE_REQUIRED'],
    [await member({ dob: null }), 'POST_AGE_REQUIRED'],
    // Bị khóa mà đã tắt hồ sơ vẫn phải thấy lý do là bị khóa, để tắt hồ sơ không thành cách né khóa.
    [await member({ locked: true, profile: false }), 'POST_LOCKED'],
  ];
  for (const [who, code] of cases) {
    const { status, body } = await post(who, 'Thử đăng bài');
    assert.equal(status, 403, code);
    assert.equal(body.code, code);
  }
});

test('chữ rỗng, sai kiểu hay dài hơn 500 ký tự trả 400 POST_INVALID', async () => {
  const author = await member();
  for (const text of [undefined, '', '    ', 42, ['a'], 'a'.repeat(501)]) {
    const { status, body } = await post(author, text);
    assert.equal(status, 400, JSON.stringify(text)?.slice(0, 20));
    assert.equal(body.code, 'POST_INVALID');
  }
});

test('mỗi người đăng tối đa 20 bài một ngày; bài thứ 21 trả 429 kèm Retry-After; xóa bài không lấy lại lượt', async () => {
  const author = await member();
  for (let i = 1; i <= 20; i += 1) assert.equal((await post(author, `Bài số ${i}`)).status, 201);
  const first = (await Post.findOne({ authorId: author.id }).lean())._id;
  assert.equal((await request(`/posts/${first}`, { method: 'DELETE', as: author })).status, 204);
  const response = await fetch(baseUrl() + '/posts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
    body: JSON.stringify({ text: 'Bài thứ 21' }),
  });
  assert.equal(response.status, 429);
  assert.equal((await response.json()).code, 'POST_DAILY_LIMIT');
  assert.ok(Number(response.headers.get('retry-after')) > 0);
});

test('10 request song song khi đã có 19 bài hôm nay thì chỉ đúng một bài được tạo', async () => {
  const author = await member();
  for (let i = 1; i <= 19; i += 1) await post(author, `Bài số ${i}`);
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => post(author, `Song song ${i}`)));
  assert.equal(results.filter(r => r.status === 201).length, 1, results.map(r => r.status).join());
  assert.ok(results.filter(r => r.status !== 201).every(r => r.body.code === 'POST_DAILY_LIMIT'));
  assert.equal(await Post.countDocuments({ authorId: author.id }), 20);
});

test('đăng bài cùng lúc với tắt hồ sơ không bao giờ để sót bài của người đã tắt hồ sơ', async () => {
  for (let round = 0; round < 12; round += 1) {
    const author = await member();
    await Promise.all([
      post(author, 'Đăng đúng lúc tắt hồ sơ'),
      post(author, 'Đăng đúng lúc tắt hồ sơ lần nữa'),
      request('/community/me', { method: 'DELETE', as: author }),
    ]);
    if (!(await CommunityProfile.exists({ userId: author.id }))) {
      assert.equal(await Post.countDocuments({ authorId: author.id }), 0, `vòng ${round}`);
    }
  }
});

test('bảng tin ẩn bài bị ẩn, bài gắn giải, và bài của người bị khóa tài khoản, dưới 16 tuổi hay có Block hai chiều', async () => {
  const viewer = await member();
  const shown = await member();
  const banned = await member();
  const young = await member();
  const blockedByViewer = await member();
  const blockedViewer = await member();
  const make = async (who, extra = {}) => String((await Post.create({ authorId: who.id, text: 'Bài của ' + who.fullName, ...extra }))._id);

  const visible = await make(shown);
  const hidden = await make(shown, { hiddenAt: new Date() });
  const forum = await make(shown, { eventId: banned.id });
  const fromBanned = await make(banned);
  const fromYoung = await make(young);
  const fromBlocked = await make(blockedByViewer);
  const fromBlocker = await make(blockedViewer);
  await User.updateOne({ _id: banned.id }, { $set: { status: 'BANNED' } });
  await RunnerProfile.updateOne({ userId: young.id }, { $set: { dob: new Date(yearsAgo(15)) } });
  await Block.create([{ blockerId: viewer.id, blockedId: blockedByViewer.id }, { blockerId: blockedViewer.id, blockedId: viewer.id }]);

  const ids = await walk(cursor => feed(viewer, cursor));
  assert.ok(ids.includes(visible));
  for (const id of [hidden, forum, fromBanned, fromYoung, fromBlocked, fromBlocker]) assert.ok(!ids.includes(id), id);
});

test('bài còn sót của người không còn hồ sơ cộng đồng thì không hiện, bảng tin không lỗi', async () => {
  const viewer = await member();
  const author = await member();
  const orphan = String((await Post.create({ authorId: author.id, text: 'Bài trước khi tắt hồ sơ' }))._id);
  await CommunityProfile.deleteOne({ userId: author.id });
  const ids = await walk(cursor => feed(viewer, cursor));
  assert.ok(!ids.includes(orphan));
});

test('lật trang bằng cursor đủ mọi bài, đúng thứ tự mới nhất trước, kể cả các bài cùng mili giây', async () => {
  const viewer = await member();
  const author = await member();
  const sameMs = new Date('2026-11-29T01:00:00.000Z');
  // Ghi thẳng vào collection để tự đặt createdAt (timestamps của Mongoose sẽ ghi đè). 15 bài đầu cùng một mili giây
  // để thử phá hòa bằng _id.
  const authorId = new mongoose.Types.ObjectId(author.id);
  await Post.collection.insertMany(Array.from({ length: 45 }, (_, i) => {
    const createdAt = i < 15 ? sameMs : new Date(sameMs.getTime() - i * 1000);
    return { authorId, text: `Nhật ký chạy ${i}`, likeCount: 0, reportCount: 0, hiddenAt: null, hiddenBy: null, eventId: null, createdAt, updatedAt: createdAt };
  }));
  const expected = (await Post.find({ authorId: author.id }).sort({ createdAt: -1, _id: -1 }).lean()).map(doc => String(doc._id));

  const first = await byHandle(viewer, author.handle);
  assert.equal(first.body.posts.length, 20);
  const ids = await walk(cursor => byHandle(viewer, author.handle, cursor));
  assert.deepEqual(ids, expected);
  assert.equal(new Set(ids).size, 45);
});

test('truy vấn bảng tin và bài theo hồ sơ đi theo index, không quét cả collection', async () => {
  const author = await member();
  const now = new Date();
  const cursor = { $or: [{ createdAt: { $lt: now } }, { createdAt: now, _id: { $lt: new mongoose.Types.ObjectId() } }] };
  const plans = [
    { hiddenAt: null, eventId: null },
    { hiddenAt: null, eventId: null, ...cursor },
    { authorId: new mongoose.Types.ObjectId(author.id), hiddenAt: null, eventId: null, ...cursor },
  ];
  for (const match of plans) {
    const plan = JSON.stringify(await Post.aggregate(visiblePostsPipeline(match, now, 21)).explain());
    assert.ok(plan.includes('IXSCAN'), plan.slice(0, 300));
    assert.ok(!plan.includes('COLLSCAN'), plan.slice(0, 300));
  }
});

test('bài theo hồ sơ: handle không tồn tại hay có Block đều trả cùng 404 như hồ sơ', async () => {
  const viewer = await member();
  const blocker = await member();
  await Block.create({ blockerId: blocker.id, blockedId: viewer.id });
  for (const handle of ['khong-co-ai', blocker.handle, 'SAI MẪU']) {
    const { status, body } = await byHandle(viewer, encodeURIComponent(handle));
    assert.equal(status, 404, handle);
    assert.equal(body.code, 'COMMUNITY_NOT_FOUND');
  }
});

test('bài của người khác có mine=false; route bài đăng không cho trình duyệt lưu đệm', async () => {
  const author = await member();
  const viewer = await member();
  const created = await post(author, 'Ai chạy cùng sáng chủ nhật không?');
  const { body } = await byHandle(viewer, author.handle);
  const item = body.posts.find(p => p.id === created.body.post.id);
  assert.equal(item.mine, false);
  const response = await fetch(baseUrl() + '/posts', { headers: { Authorization: `Bearer ${viewer.token}` } });
  assert.equal(response.headers.get('cache-control'), 'no-store');
});
