// Diễn đàn theo giải (P27, task 6): bài gắn eventId chỉ hiện trong diễn đàn của đúng giải đó, không lẫn vào bảng tin
// chung; chỉ đăng được vào giải đang công bố (không nháp, không bị hủy, không bị Super Admin ẩn hay tạm ngừng); bài của
// người có vé giải đó được đánh dấu "Đã đăng ký".
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-posts-forum-test-secret';

const { app } = require('../../src/backend/server');
const Event = require('../../src/backend/models/Event');
const Registration = require('../../src/backend/models/Registration');
const Post = require('../../src/backend/models/Post');
const { visiblePostsPipeline } = require('../../src/backend/services/postService');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_forum' });
const { request } = harness;
const { member } = createChatFixtures(harness);

before(harness.start);
after(harness.stop);

let seq = 0;
// Ghi thẳng giải vào collection: test chỉ cần trạng thái giải, không cần cả luồng tạo giải của ban tổ chức.
async function event(status = 'REGISTRATION_OPEN', moderation = 'ACTIVE') {
  seq += 1;
  const { insertedId } = await Event.collection.insertOne({ slug: `forum-test-${seq}`, name: `Giải thử ${seq}`, status, moderation: { state: moderation } });
  return String(insertedId);
}
const post = (as, text, eventId) => request('/posts', { method: 'POST', as, body: { text, eventId } });
const forum = (as, eventId) => request(`/posts?eventId=${eventId}`, { as });

test('bài diễn đàn chỉ hiện ở đúng giải, không lẫn vào bảng tin chung; người có vé được đánh dấu Đã đăng ký', async () => {
  const runner = await member();
  const guest = await member();
  const a = await event(), b = await event();
  await Registration.collection.insertOne({ userId: new mongoose.Types.ObjectId(runner.id), eventId: new mongoose.Types.ObjectId(a), status: 'CONFIRMED' });
  const mine = await post(runner, 'Ai ở Huế đi chung xe tới vạch xuất phát không?', a);
  assert.equal(mine.status, 201, JSON.stringify(mine.body));
  const theirs = await post(guest, 'Mình chưa có vé, ai nhượng lại qua mục chuyển nhượng không?', a);
  const items = (await forum(guest, a)).body.posts;
  assert.deepEqual(items.map(p => p.id).sort(), [mine.body.post.id, theirs.body.post.id].sort());
  assert.equal(items.find(p => p.id === mine.body.post.id).registered, true);
  assert.equal(items.find(p => p.id === theirs.body.post.id).registered, false);
  assert.deepEqual((await forum(guest, b)).body.posts, []);
  const general = (await request('/posts', { as: guest })).body.posts.map(p => p.id);
  assert.ok(!general.includes(mine.body.post.id));
});

test('giải nháp, đã hủy, bị ẩn hay tạm ngừng, hoặc id sai thì không đăng vào diễn đàn được', async () => {
  const runner = await member();
  for (const [status, moderation] of [['DRAFT', 'ACTIVE'], ['CANCELLED', 'ACTIVE'], ['REGISTRATION_OPEN', 'HIDDEN'], ['REGISTRATION_OPEN', 'SUSPENDED']]) {
    const { status: code, body } = await post(runner, 'Thử đăng', await event(status, moderation));
    assert.equal(code, 404, `${status}/${moderation}`);
    assert.equal(body.code, 'POST_NOT_FOUND');
  }
  assert.equal((await post(runner, 'Thử đăng', 'khong-phai-id')).status, 400);
  assert.equal((await post(runner, 'Thử đăng', String(new mongoose.Types.ObjectId()))).status, 404);
  assert.equal(await Post.countDocuments({ authorId: runner.id }), 0);
});

test('xem diễn đàn: eventId sai thì 400, không trộn eventId với feed=following', async () => {
  const runner = await member();
  assert.equal((await forum(runner, 'abc')).status, 400);
  assert.equal((await request(`/posts?eventId=${await event()}&feed=following`, { as: runner })).status, 400);
});

test('truy vấn diễn đàn đi theo index', async () => {
  const match = { eventId: new mongoose.Types.ObjectId(), hiddenAt: null };
  const plan = JSON.stringify(await Post.aggregate(visiblePostsPipeline(match, new Date(), 21)).explain());
  // Phải đi thẳng vào index của diễn đàn, không đi index bảng tin chung rồi lọc eventId từng bài.
  assert.ok(plan.includes('eventId_1_createdAt_-1__id_-1') && !plan.includes('COLLSCAN'), plan.slice(0, 400));
});
