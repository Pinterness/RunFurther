// Các lỗi nhóm 3 chuyên gia tìm thấy khi soát cả làn cộng đồng (P20, P21, P27) ngày 30-11; mỗi test giữ một lỗi không
// quay lại. Các test "đua" chạy nhiều vòng vì lỗi chỉ hiện khi hai lệnh chen nhau.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-posts-panel-fixes-test-secret';

const { app } = require('../../src/backend/server');
const Event = require('../../src/backend/models/Event');
const Block = require('../../src/backend/models/Block');
const ChatMember = require('../../src/backend/models/ChatMember');
const CommunityProfile = require('../../src/backend/models/CommunityProfile');
const Post = require('../../src/backend/models/Post');
const PostLike = require('../../src/backend/models/PostLike');
const PostComment = require('../../src/backend/models/PostComment');
const Follow = require('../../src/backend/models/Follow');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_panel' });
const { request, createUser, baseUrl } = harness;
const { member } = createChatFixtures(harness);
let admin;

before(async () => {
  await harness.start();
  admin = await createUser({ role: 'SUPER_ADMIN', dob: '1980-01-01' });
});
after(harness.stop);

const newPost = async (who, extra = {}) => String((await Post.create({ authorId: who.id, text: 'Bài thử', ...extra }))._id);
const turnOff = who => request('/community/me', { method: 'DELETE', as: who });
// Những dòng của người không còn hồ sơ cộng đồng: phải luôn rỗng sau khi tắt hồ sơ.
async function orphans(Model, field) {
  const withProfile = new Set((await CommunityProfile.find().select({ userId: 1 }).lean()).map(p => String(p.userId)));
  return (await Model.find().lean()).filter(row => !withProfile.has(String(row[field])));
}

test('theo dõi đúng lúc người kia tắt hồ sơ không để sót quan hệ theo dõi', async () => {
  for (let round = 0; round < 10; round += 1) {
    const fan = await member();
    const star = await member();
    await Promise.allSettled([request(`/posts/follows/${star.handle}`, { method: 'PUT', as: fan }), turnOff(star)]);
  }
  assert.deepEqual(await orphans(Follow, 'followeeId'), []);
});

test('thích hay bình luận đúng lúc chính mình tắt hồ sơ không để sót lượt thích hay bình luận', async () => {
  for (let round = 0; round < 10; round += 1) {
    const author = await member();
    const who = await member();
    const id = await newPost(author);
    await Promise.allSettled([
      request(`/posts/${id}/like`, { method: 'PUT', as: who }),
      request(`/posts/${id}/comments`, { method: 'POST', as: who, body: { text: 'chen ngang' } }),
      turnOff(who),
    ]);
  }
  assert.deepEqual(await orphans(PostLike, 'userId'), []);
  assert.deepEqual(await orphans(PostComment, 'authorId'), []);
});

test('tắt hồ sơ xóa cả bình luận của người khác dưới bài của mình', async () => {
  const author = await member();
  const friend = await member();
  const id = await newPost(author);
  await request(`/posts/${id}/comments`, { method: 'POST', as: friend, body: { text: 'bình luận của bạn' } });
  await turnOff(author);
  assert.equal(await PostComment.countDocuments({ postId: id }), 0);
});

test('xóa một bình luận đã bị admin ẩn thì commentCount không bị trừ lần nữa', async () => {
  const author = await member();
  const writer = await member();
  const reporter = await member();
  const id = await newPost(author);
  const keep = (await request(`/posts/${id}/comments`, { method: 'POST', as: writer, body: { text: 'giữ lại' } })).body.comment.id;
  const bad = (await request(`/posts/${id}/comments`, { method: 'POST', as: writer, body: { text: 'xấu' } })).body.comment.id;
  const rid = (await request(`/posts/${id}/comments/${bad}/report`, { method: 'POST', as: reporter, body: { reason: 'SPAM' } })).body.report.id;
  await request(`/posts/admin/reports/${rid}/resolve`, { method: 'POST', as: admin, body: { action: 'HIDE' } });
  assert.equal((await Post.findById(id).lean()).commentCount, 1);
  assert.equal((await request(`/posts/${id}/comments/${bad}`, { method: 'DELETE', as: writer })).status, 204);
  assert.equal((await Post.findById(id).lean()).commentCount, 1, 'chỉ còn bình luận "giữ lại"');
  assert.ok(keep);
});

test('giới hạn tốc độ đếm theo token đã chuẩn hóa: thêm khoảng trắng vào header không lách được', async () => {
  const author = await member();
  const who = await member();
  const id = await newPost(author);
  let limited = 0;
  for (let i = 0; i < 40; i += 1) {
    const response = await fetch(`${baseUrl()}/posts/${id}/like`, { method: 'PUT', headers: { Authorization: 'Bearer ' + ' '.repeat(i) + who.token } });
    if (response.status === 429) limited += 1;
  }
  assert.ok(limited > 0, 'phải bị chặn sau 30 lệnh ghi trong một phút');
});

test('mỗi người báo cáo tối đa 20 lần mỗi ngày', async () => {
  const author = await member();
  const reporter = await member();
  const ids = [];
  for (let i = 0; i < 21; i += 1) ids.push(await newPost(author));
  for (const id of ids.slice(0, 20)) assert.equal((await request(`/posts/${id}/report`, { method: 'POST', as: reporter, body: { reason: 'SPAM' } })).status, 201);
  const over = await request(`/posts/${ids[20]}/report`, { method: 'POST', as: reporter, body: { reason: 'SPAM' } });
  assert.equal(over.status, 429);
  assert.equal(over.body.code, 'POST_DAILY_LIMIT');
});

test('hàng chờ báo cáo có phân trang: báo cáo cũ không bị báo cáo rác đẩy mất', async () => {
  const author = await member();
  const victim = await newPost(author);
  const real = await member();
  const realReport = (await request(`/posts/${victim}/report`, { method: 'POST', as: real, body: { reason: 'SCAM' } })).body.report.id;
  for (let i = 0; i < 3; i += 1) {
    const spammer = await member();
    for (let j = 0; j < 20; j += 1) await request(`/posts/${await newPost(author)}/report`, { method: 'POST', as: spammer, body: { reason: 'SPAM' } });
  }
  const ids = [];
  let cursor;
  for (let page = 0; page < 5; page += 1) {
    const { body } = await request('/posts/admin/reports?status=OPEN' + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''), { as: admin });
    ids.push(...body.reports.map(r => r.id));
    if (!body.nextCursor) break;
    cursor = body.nextCursor;
  }
  assert.ok(ids.includes(realReport));
  assert.equal(new Set(ids).size, ids.length);
});

test('bỏ theo dõi người đã chặn mình không lộ số người theo dõi của họ', async () => {
  const fan = await member();
  const star = await member();
  await request(`/posts/follows/${star.handle}`, { method: 'PUT', as: fan });
  await Block.create({ blockerId: star.id, blockedId: fan.id });
  const { status, body } = await request(`/posts/follows/${star.handle}`, { method: 'DELETE', as: fan });
  assert.equal(status, 200);
  assert.deepEqual(body, { following: false });
});

test('bài diễn đàn của giải bị ẩn thì không đọc, bình luận, thích được; giải đã hủy thì chỉ đọc', async () => {
  const author = await member();
  const who = await member();
  const make = async (status, moderation) => {
    const { insertedId } = await Event.collection.insertOne({ slug: 'panel-' + crypto.randomUUID(), name: 'Giải', status, moderation: { state: moderation } });
    return newPost(author, { eventId: insertedId });
  };
  const hidden = await make('REGISTRATION_OPEN', 'HIDDEN');
  assert.equal((await request(`/posts/${hidden}/comments`, { as: who })).status, 404);
  assert.equal((await request(`/posts/${hidden}/comments`, { method: 'POST', as: who, body: { text: 'x' } })).status, 404);
  assert.equal((await request(`/posts/${hidden}/like`, { method: 'PUT', as: who })).status, 404);
  const cancelled = await make('CANCELLED', 'ACTIVE');
  assert.equal((await request(`/posts/${cancelled}/comments`, { as: who })).status, 200);
  assert.equal((await request(`/posts/${cancelled}/comments`, { method: 'POST', as: who, body: { text: 'x' } })).status, 404);
  assert.equal((await request(`/posts/${cancelled}/like`, { method: 'PUT', as: who })).status, 404);
});

test('chặn trong chat gỡ quan hệ theo dõi cả hai chiều', async () => {
  const a = await member();
  const b = await member();
  await request(`/posts/follows/${b.handle}`, { method: 'PUT', as: a });
  await request(`/posts/follows/${a.handle}`, { method: 'PUT', as: b });
  const invite = await request('/chat/invites', { method: 'POST', as: a, body: { handle: b.handle, text: 'chào', clientMessageId: crypto.randomUUID() } });
  const conversationId = invite.body.conversation?.id ?? invite.body.id;
  assert.equal((await request(`/chat/conversations/${conversationId}/block`, { method: 'POST', as: b })).status < 300, true, JSON.stringify(invite.body));
  assert.equal(await Follow.countDocuments({ $or: [{ followerId: a.id, followeeId: b.id }, { followerId: b.id, followeeId: a.id }] }), 0);
});

test('bỏ thích bài không còn thấy được thì không trả số lượt thích', async () => {
  const author = await member();
  const who = await member();
  const id = await newPost(author);
  await request(`/posts/${id}/like`, { method: 'PUT', as: who });
  await Post.updateOne({ _id: id }, { $set: { hiddenAt: new Date() } });
  const { body } = await request(`/posts/${id}/like`, { method: 'DELETE', as: who });
  assert.deepEqual(body, { liked: false });
});

test('hàng chờ admin tìm khóa theo lockReportId bằng index', async () => {
  const keys = (await ChatMember.collection.indexes()).map(index => JSON.stringify(index.key));
  assert.ok(keys.includes(JSON.stringify({ lockReportId: 1 })), keys.join());
  assert.ok(mongoose.connection.readyState === 1);
});
