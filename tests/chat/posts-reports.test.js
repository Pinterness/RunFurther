// Báo cáo bài đăng và xử lý của Super Admin (P20, task 6). Người dùng báo cáo bài của người khác; báo cáo lưu bản chụp
// chữ của bài. Super Admin bỏ qua, ẩn bài, hoặc khóa người đăng; khóa dùng chung cờ ChatMember.lockedAt nên người bị
// khóa không đăng bài và cũng không nhắn tin được. Bỏ khóa đi qua chính báo cáo đã khóa.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-posts-reports-test-secret';

const { app } = require('../../src/backend/server');
const Block = require('../../src/backend/models/Block');
const Post = require('../../src/backend/models/Post');
const PostReport = require('../../src/backend/models/PostReport');
const Report = require('../../src/backend/models/Report');
const ChatMember = require('../../src/backend/models/ChatMember');
const chatReports = require('../../src/backend/services/chatReports');
const mongoose = require('mongoose');
const { senderEligible } = require('../../src/backend/services/chatGate');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_reports' });
const { request, createUser } = harness;
const { member } = createChatFixtures(harness);
let admin;

before(async () => {
  await harness.start();
  admin = await createUser({ role: 'SUPER_ADMIN', dob: '1980-01-01' });
});
after(harness.stop);

const report = (as, id, body = { reason: 'SPAM' }) => request(`/posts/${id}/report`, { method: 'POST', as, body });
const queue = (status = 'OPEN', as = admin) => request(`/posts/admin/reports?status=${status}`, { as });
const resolve = (id, action) => request(`/posts/admin/reports/${id}/resolve`, { method: 'POST', as: admin, body: { action } });
const unlock = id => request(`/posts/admin/reports/${id}/unlock`, { method: 'POST', as: admin });
const newPost = async (who, text = 'Bán vé 21K giá rẻ, chuyển khoản trước nhé') => String((await Post.create({ authorId: who.id, text }))._id);
const feedIds = async as => (await request('/posts', { as })).body.posts.map(p => p.id);

test('báo cáo lưu bản chụp bài; báo cáo lại (kể cả song song) trả báo cáo cũ; reportCount chỉ tăng một', async () => {
  const author = await member();
  const reporter = await member();
  const id = await newPost(author);
  const [a, b] = await Promise.all([report(reporter, id), report(reporter, id)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(a.body.report.id, b.body.report.id);
  assert.deepEqual(Object.keys(a.body.report).sort(), ['id', 'reason', 'status']);
  const saved = await PostReport.findById(a.body.report.id).lean();
  assert.equal(saved.snapshot.text, 'Bán vé 21K giá rẻ, chuyển khoản trước nhé');
  assert.equal(String(saved.reportedUserId), author.id);
  assert.equal((await Post.findById(id).lean()).reportCount, 1);
});

test('không báo cáo được bài của chính mình, lý do lạ hay ghi chú quá dài; bài không thấy được thì 404', async () => {
  const author = await member();
  const reporter = await member();
  const blocker = await member();
  await Block.create({ blockerId: blocker.id, blockedId: reporter.id });
  const id = await newPost(author);
  for (const [as, body] of [[author, { reason: 'SPAM' }], [reporter, { reason: 'GHET' }], [reporter, { reason: 'OTHER', note: 'x'.repeat(501) }]]) {
    const { status, body: res } = await report(as, id, body);
    assert.equal(status, 400, JSON.stringify(body).slice(0, 40));
    assert.equal(res.code, 'POST_REPORT_INVALID');
  }
  for (const target of [await newPost(blocker), String((await Post.create({ authorId: author.id, text: 'đã ẩn', hiddenAt: new Date() }))._id), 'xyz']) {
    const { status, body } = await report(reporter, target);
    assert.equal(status, 404, target);
    assert.equal(body.code, 'POST_NOT_FOUND');
  }
});

test('báo cáo lại bài đã bị ẩn trả báo cáo cũ (200) thay vì 404', async () => {
  const author = await member();
  const reporter = await member();
  const id = await newPost(author);
  const first = (await report(reporter, id)).body.report;
  await resolve(first.id, 'HIDE');
  const again = await report(reporter, id);
  assert.equal(again.status, 200);
  assert.equal(again.body.report.id, first.id);
  assert.equal(again.body.report.status, 'HIDDEN');
});

test('chỉ Super Admin xem được hàng chờ; hàng chờ có bản chụp kể cả khi tác giả đã xóa bài, không lộ id hay email', async () => {
  const author = await member({ fullName: 'Tác Giả Bị Báo' });
  const reporter = await member({ fullName: 'Người Báo Cáo' });
  const id = await newPost(author, 'Nội dung xấu cần xử lý');
  const created = await report(reporter, id, { reason: 'HARASSMENT', note: 'Nói tục' });
  assert.equal((await queue('OPEN', reporter)).status, 403);

  await request(`/posts/${id}`, { method: 'DELETE', as: author });
  const { status, body } = await queue();
  assert.equal(status, 200);
  const item = body.reports.find(r => r.id === created.body.report.id);
  assert.equal(item.reason, 'HARASSMENT');
  assert.equal(item.note, 'Nói tục');
  assert.equal(item.post.text, 'Nội dung xấu cần xử lý');
  assert.equal(item.post.deleted, true);
  assert.equal(item.reporter.displayName, 'Người Báo Cáo');
  assert.equal(item.reported.displayName, 'Tác Giả Bị Báo');
  assert.equal(item.reported.locked, false);
  const json = JSON.stringify(item);
  for (const secret of [author.id, reporter.id, author.email, reporter.email]) assert.ok(!json.includes(secret), secret);
  assert.equal((await queue('LẠ')).status, 400);
});

test('ẩn bài: bài biến khỏi bảng tin, báo cáo khác đang mở của cùng bài cũng được đóng; xử lý lại trả 409', async () => {
  const author = await member();
  const first = await member();
  const second = await member();
  const id = await newPost(author);
  const r1 = (await report(first, id)).body.report.id;
  const r2 = (await report(second, id)).body.report.id;
  assert.ok((await feedIds(first)).includes(id));

  const { status, body } = await resolve(r1, 'HIDE');
  assert.equal(status, 200);
  assert.equal(body.report.status, 'HIDDEN');
  assert.ok(!(await feedIds(first)).includes(id));
  assert.equal((await PostReport.findById(r2).lean()).status, 'HIDDEN');
  const again = await resolve(r1, 'DISMISS');
  assert.equal(again.status, 409);
  assert.equal(again.body.code, 'POST_REPORT_HANDLED');
  assert.equal((await resolve('64b000000000000000000000', 'HIDE')).status, 404);
  assert.equal((await resolve(r2, 'XOA')).status, 400);
});

test('bỏ qua báo cáo thì bài vẫn hiện', async () => {
  const author = await member();
  const reporter = await member();
  const id = await newPost(author, 'Bài bình thường');
  const rid = (await report(reporter, id)).body.report.id;
  assert.equal((await resolve(rid, 'DISMISS')).body.report.status, 'DISMISSED');
  assert.ok((await feedIds(reporter)).includes(id));
});

// Báo cáo chat ghi thẳng vào DB: resolveReport của chat chỉ cần tài liệu báo cáo, không cần cuộc trò chuyện thật.
const chatReport = (reporter, reported) => Report.create({
  reporterId: reporter.id, reportedUserId: reported.id, conversationId: new mongoose.Types.ObjectId(),
  message: { seq: 1, text: 'tin quấy rối', sentAt: new Date() }, reason: 'HARASSMENT',
});

test('đã bị khóa từ báo cáo chat thì khóa từ báo cáo bài không ghi đè; bỏ khóa vẫn đi qua báo cáo chat', async () => {
  const author = await member();
  const reporter = await member();
  const chat = await chatReport(reporter, author);
  await chatReports.resolveReport(admin.id, String(chat._id), { action: 'LOCK' });
  const rid = (await report(reporter, await newPost(author))).body.report.id;

  assert.equal((await resolve(rid, 'LOCK')).body.report.status, 'LOCKED');
  assert.equal(String((await ChatMember.findOne({ userId: author.id }).lean()).lockReportId), String(chat._id));
  assert.equal((await unlock(rid)).status, 409);
  await chatReports.unlockFromReport(String(chat._id));
  assert.equal((await ChatMember.findOne({ userId: author.id }).lean()).lockedAt, null);
});

test('đã bị khóa từ báo cáo bài thì khóa từ báo cáo chat không ghi đè; bỏ khóa vẫn đi qua báo cáo bài', async () => {
  const author = await member();
  const reporter = await member();
  const rid = (await report(reporter, await newPost(author))).body.report.id;
  await resolve(rid, 'LOCK');
  const chat = await chatReport(reporter, author);
  await chatReports.resolveReport(admin.id, String(chat._id), { action: 'LOCK' });

  assert.equal(String((await ChatMember.findOne({ userId: author.id }).lean()).lockReportId), rid);
  await assert.rejects(chatReports.unlockFromReport(String(chat._id)), error => error.statusCode === 409);
  assert.equal((await unlock(rid)).status, 204);
});

test('khóa người đăng: ẩn bài, chặn cả đăng bài lẫn nhắn tin; bỏ khóa qua đúng báo cáo đó thì đăng lại được', async () => {
  const author = await member();
  const reporter = await member();
  const id = await newPost(author);
  const rid = (await report(reporter, id, { reason: 'SCAM' })).body.report.id;

  assert.equal((await resolve(rid, 'LOCK')).body.report.status, 'LOCKED');
  assert.ok(!(await feedIds(reporter)).includes(id));
  const blocked = await request('/posts', { method: 'POST', as: author, body: { text: 'Thử đăng lại' } });
  assert.equal(blocked.body.code, 'POST_LOCKED');
  assert.deepEqual(await senderEligible(author.id), { ok: false, reason: 'LOCKED' });
  const listed = (await queue('LOCKED')).body.reports.find(r => r.id === rid);
  assert.equal(listed.reported.locked, true);

  assert.equal((await unlock(rid)).status, 204);
  assert.equal((await request('/posts', { method: 'POST', as: author, body: { text: 'Mình xin lỗi mọi người' } })).status, 201);
  const twice = await unlock(rid);
  assert.equal(twice.status, 409);
  assert.equal(twice.body.code, 'POST_REPORT_HANDLED');
});
