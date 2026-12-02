// Các lỗi tìm thấy khi soát code P27 (bình luận, theo dõi, diễn đàn), mỗi test giữ cho một lỗi không quay lại.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-posts-review-fixes-test-secret';

const { app } = require('../../src/backend/server');
const Event = require('../../src/backend/models/Event');
const Registration = require('../../src/backend/models/Registration');
const Block = require('../../src/backend/models/Block');
const Post = require('../../src/backend/models/Post');
const PostReport = require('../../src/backend/models/PostReport');
const Follow = require('../../src/backend/models/Follow');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_review' });
const { request, createUser } = harness;
const { member } = createChatFixtures(harness);
let admin;

before(async () => {
  await harness.start();
  admin = await createUser({ role: 'SUPER_ADMIN', dob: '1980-01-01' });
});
after(harness.stop);

let seq = 0;
async function event(status = 'REGISTRATION_OPEN', moderation = 'ACTIVE') {
  seq += 1;
  const { insertedId } = await Event.collection.insertOne({ slug: `review-${seq}`, name: `Giải ${seq}`, status, moderation: { state: moderation } });
  return String(insertedId);
}
// qrToken và payment.bookingId riêng cho mỗi vé vì collection có index unique trên hai trường này.
const ticket = (who, eventId, status) => Registration.collection.insertOne({ userId: new mongoose.Types.ObjectId(who.id), eventId: new mongoose.Types.ObjectId(eventId), status, qrToken: 'review-' + new mongoose.Types.ObjectId(), payment: { bookingId: new mongoose.Types.ObjectId() } });

test('vé đã chuyển nhượng không còn nhãn Đã đăng ký; bài vừa đăng vào diễn đàn có nhãn ngay', async () => {
  const seller = await member();
  const holder = await member();
  const id = await event();
  await ticket(seller, id, 'TRANSFERRED');
  await ticket(holder, id, 'PENDING_TRANSFER');
  const sold = await request('/posts', { method: 'POST', as: seller, body: { text: 'Mình đã nhượng vé rồi', eventId: id } });
  const kept = await request('/posts', { method: 'POST', as: holder, body: { text: 'Vé mình đang rao nhượng', eventId: id } });
  assert.equal(sold.body.post.registered, false);
  assert.equal(kept.body.post.registered, true);
  const items = (await request(`/posts?eventId=${id}`, { as: holder })).body.posts;
  assert.equal(items.find(p => p.id === sold.body.post.id).registered, false);
  assert.equal(items.find(p => p.id === kept.body.post.id).registered, true);
});

test('diễn đàn của giải bị ẩn, tạm ngừng hay còn nháp thì không xem được; giải đã hủy vẫn xem được', async () => {
  const viewer = await member();
  for (const [status, moderation] of [['REGISTRATION_OPEN', 'HIDDEN'], ['REGISTRATION_OPEN', 'SUSPENDED'], ['DRAFT', 'ACTIVE']]) {
    const { status: code, body } = await request(`/posts?eventId=${await event(status, moderation)}`, { as: viewer });
    assert.equal(code, 404, `${status}/${moderation}`);
    assert.equal(body.code, 'POST_NOT_FOUND');
  }
  assert.equal((await request(`/posts?eventId=${await event('CANCELLED')}`, { as: viewer })).status, 200);
});

test('bị chặn rồi vẫn bỏ theo dõi được', async () => {
  const fan = await member();
  const star = await member();
  await request(`/posts/follows/${star.handle}`, { method: 'PUT', as: fan });
  await Block.create({ blockerId: star.id, blockedId: fan.id });
  const { status } = await request(`/posts/follows/${star.handle}`, { method: 'DELETE', as: fan });
  assert.equal(status, 200);
  assert.equal(await Follow.countDocuments({ followerId: fan.id }), 0);
});

test('gửi song song khi đang theo dõi 499 người thì chỉ thêm được đúng 1', async () => {
  const fan = await member();
  await Follow.insertMany(Array.from({ length: 499 }, () => ({ followerId: fan.id, followeeId: new mongoose.Types.ObjectId() })));
  const stars = await Promise.all(Array.from({ length: 5 }, () => member()));
  const results = await Promise.all(stars.map(star => request(`/posts/follows/${star.handle}`, { method: 'PUT', as: fan })));
  assert.equal(results.filter(r => r.status === 200).length, 1, results.map(r => r.status).join());
  assert.equal(await Follow.countDocuments({ followerId: fan.id }), 500);
});

test('ẩn cả bài thì đóng luôn các báo cáo bình luận đang mở của bài đó', async () => {
  const author = await member();
  const writer = await member();
  const reporter = await member();
  const postId = String((await Post.create({ authorId: author.id, text: 'Bài có bình luận xấu' }))._id);
  const cid = (await request(`/posts/${postId}/comments`, { method: 'POST', as: writer, body: { text: 'bình luận xấu' } })).body.comment.id;
  const onPost = (await request(`/posts/${postId}/report`, { method: 'POST', as: reporter, body: { reason: 'SPAM' } })).body.report.id;
  const onComment = (await request(`/posts/${postId}/comments/${cid}/report`, { method: 'POST', as: reporter, body: { reason: 'SPAM' } })).body.report.id;
  await request(`/posts/admin/reports/${onPost}/resolve`, { method: 'POST', as: admin, body: { action: 'HIDE' } });
  assert.equal((await PostReport.findById(onComment).lean()).status, 'HIDDEN');
});

test('index cũ còn sót thì báo cáo bình luận trả 409, không vỡ thành 500', async () => {
  const author = await member();
  const writer = await member();
  const reporter = await member();
  const postId = String((await Post.create({ authorId: author.id, text: 'Bài thử index cũ' }))._id);
  const cid = (await request(`/posts/${postId}/comments`, { method: 'POST', as: writer, body: { text: 'bình luận' } })).body.comment.id;
  await request(`/posts/${postId}/report`, { method: 'POST', as: reporter, body: { reason: 'SPAM' } });
  // Index cũ chỉ trên báo cáo của người này (partial), vì các test trước đã có cặp (người báo cáo, bài) trùng hợp lệ.
  await PostReport.collection.createIndex({ reporterId: 1, postId: 1 }, { unique: true, partialFilterExpression: { reporterId: new mongoose.Types.ObjectId(reporter.id) } });
  try {
    const { status } = await request(`/posts/${postId}/comments/${cid}/report`, { method: 'POST', as: reporter, body: { reason: 'SPAM' } });
    assert.equal(status, 409);
  } finally {
    await PostReport.dropLegacyIndexes();
  }
});
