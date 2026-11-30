// Bình luận một cấp dưới bài đăng (P27, task 1–2): cùng luật với đăng bài (có hồ sơ, đủ 16 tuổi, chưa bị khóa), trần
// 60 bình luận mỗi ngày, ẩn bình luận của người có Block với người xem; tác giả bình luận hay tác giả bài xóa được;
// xóa bài hay tắt hồ sơ thì không để lại bình luận mồ côi; báo cáo bình luận vào cùng hàng chờ của Super Admin.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-posts-comments-test-secret';

const { app } = require('../../src/backend/server');
const Block = require('../../src/backend/models/Block');
const Post = require('../../src/backend/models/Post');
const PostComment = require('../../src/backend/models/PostComment');
const PostReport = require('../../src/backend/models/PostReport');
const CommentDailyCount = require('../../src/backend/models/CommentDailyCount');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');

const harness = createBackendHarness({ app, dbName: 'runfurther_posts_comments' });
const { request, createUser } = harness;
const { member } = createChatFixtures(harness);
let admin;

before(async () => {
  await harness.start();
  admin = await createUser({ role: 'SUPER_ADMIN', dob: '1980-01-01' });
});
after(harness.stop);

const newPost = async who => String((await Post.create({ authorId: who.id, text: 'Ai chạy dài chủ nhật?' }))._id);
const comment = (as, postId, text) => request(`/posts/${postId}/comments`, { method: 'POST', as, body: { text } });
const list = (as, postId, cursor) => request(`/posts/${postId}/comments` + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''), { as });
const removeComment = (as, postId, id) => request(`/posts/${postId}/comments/${id}`, { method: 'DELETE', as });
const countOf = async id => (await Post.findById(id).lean()).commentCount;

test('bình luận được thì 201, commentCount tăng, danh sách cũ trước mới sau và không lộ id hay email', async () => {
  const author = await member();
  const friend = await member({ fullName: 'Bạn Chạy Cùng' });
  const id = await newPost(author);
  const first = await comment(friend, id, '  Mình đi, 5 giờ nhé  ');
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.deepEqual(Object.keys(first.body.comment).sort(), ['author', 'createdAt', 'id', 'mine', 'text']);
  assert.equal(first.body.comment.text, 'Mình đi, 5 giờ nhé');
  await comment(author, id, 'Ok hẹn ở cổng công viên');
  assert.equal(await countOf(id), 2);
  const { body } = await list(friend, id);
  assert.deepEqual(body.comments.map(c => c.text), ['Mình đi, 5 giờ nhé', 'Ok hẹn ở cổng công viên']);
  assert.equal(body.comments[0].mine, true);
  const json = JSON.stringify(body);
  assert.ok(!json.includes(friend.id) && !json.includes(friend.email), json);
  const feedItem = (await request(`/posts/by/${author.handle}`, { as: friend })).body.posts.find(p => p.id === id);
  assert.equal(feedItem.commentCount, 2);
});

test('lật trang bình luận bằng cursor đủ và đúng thứ tự', async () => {
  const author = await member();
  const id = await newPost(author);
  for (let i = 0; i < 25; i += 1) await PostComment.create({ postId: id, authorId: author.id, text: `Bình luận ${i}` });
  const page1 = await list(author, id);
  assert.equal(page1.body.comments.length, 20);
  const page2 = await list(author, id, page1.body.nextCursor);
  assert.equal(page2.body.comments.length, 5);
  assert.equal(page2.body.nextCursor, null);
  assert.deepEqual([...page1.body.comments, ...page2.body.comments].map(c => c.text), Array.from({ length: 25 }, (_, i) => `Bình luận ${i}`));
});

test('không có hồ sơ, bị khóa, chữ sai hay bài không thấy được thì không bình luận được', async () => {
  const author = await member();
  const id = await newPost(author);
  assert.equal((await comment(await member({ profile: false }), id, 'xin chào')).body.code, 'POST_PROFILE_REQUIRED');
  assert.equal((await comment(await member({ locked: true }), id, 'xin chào')).body.code, 'POST_LOCKED');
  for (const text of ['', '   ', 'a'.repeat(301), 7]) assert.equal((await comment(author, id, text)).body.code, 'POST_INVALID');
  const blocker = await member();
  const viewer = await member();
  await Block.create({ blockerId: blocker.id, blockedId: viewer.id });
  assert.equal((await comment(viewer, await newPost(blocker), 'chào')).status, 404);
  assert.equal((await comment(viewer, 'khong-phai-id', 'chào')).status, 404);
});

test('bình luận của người có Block với người xem bị ẩn khỏi danh sách', async () => {
  const author = await member();
  const viewer = await member();
  const blocked = await member();
  const id = await newPost(author);
  await comment(blocked, id, 'Bình luận của người bị chặn');
  await comment(author, id, 'Bình luận thường');
  await Block.create({ blockerId: viewer.id, blockedId: blocked.id });
  assert.deepEqual((await list(viewer, id)).body.comments.map(c => c.text), ['Bình luận thường']);
});

test('tác giả bình luận hay tác giả bài xóa được; người khác nhận 404; commentCount giảm đúng', async () => {
  const author = await member();
  const writer = await member();
  const stranger = await member();
  const id = await newPost(author);
  const a = (await comment(writer, id, 'Bình luận một')).body.comment.id;
  const b = (await comment(writer, id, 'Bình luận hai')).body.comment.id;
  assert.equal((await removeComment(stranger, id, a)).status, 404);
  assert.equal((await removeComment(writer, id, a)).status, 204);
  assert.equal((await removeComment(author, id, b)).status, 204);
  assert.equal((await removeComment(author, id, b)).status, 404);
  assert.equal(await countOf(id), 0);
});

test('mỗi người bình luận tối đa 60 lần một ngày; xóa không lấy lại lượt', async () => {
  const author = await member();
  const writer = await member();
  const id = await newPost(author);
  // Đặt sẵn 59 lượt của hôm nay (giờ Việt Nam) thẳng vào bộ đếm, vì gọi API 59 lần sẽ chạm giới hạn 30 lệnh ghi mỗi phút.
  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  await CommentDailyCount.create({ userId: writer.id, day: today, count: 59 });
  const sixtieth = await comment(writer, id, 'Bình luận thứ 60');
  assert.equal(sixtieth.status, 201);
  await removeComment(writer, id, sixtieth.body.comment.id);
  const over = await comment(writer, id, 'Bình luận thứ 61');
  assert.equal(over.status, 429);
  assert.equal(over.body.code, 'POST_DAILY_LIMIT');
});

test('xóa bài xóa luôn bình luận; tắt hồ sơ xóa bình luận của người đó và trừ commentCount bài người khác', async () => {
  const author = await member();
  const leaving = await member();
  const id = await newPost(author);
  await comment(leaving, id, 'Mình sắp tắt hồ sơ');
  await comment(author, id, 'Bình luận của tác giả');
  await request('/community/me', { method: 'DELETE', as: leaving });
  assert.equal(await PostComment.countDocuments({ authorId: leaving.id }), 0);
  assert.equal(await countOf(id), 1);
  await request(`/posts/${id}`, { method: 'DELETE', as: author });
  assert.equal(await PostComment.countDocuments({ postId: id }), 0);
});

test('báo cáo bình luận vào hàng chờ chung; báo cáo bài và bình luận của cùng bài không đụng nhau; ẩn bình luận', async () => {
  const author = await member();
  const writer = await member();
  const reporter = await member();
  const id = await newPost(author);
  const cid = (await comment(writer, id, 'Bình luận xấu cần báo cáo')).body.comment.id;
  const onPost = await request(`/posts/${id}/report`, { method: 'POST', as: reporter, body: { reason: 'SPAM' } });
  const onComment = await request(`/posts/${id}/comments/${cid}/report`, { method: 'POST', as: reporter, body: { reason: 'HARASSMENT' } });
  assert.equal(onPost.status, 201);
  assert.equal(onComment.status, 201);
  assert.notEqual(onPost.body.report.id, onComment.body.report.id);
  assert.equal((await request(`/posts/${id}/comments/${cid}/report`, { method: 'POST', as: reporter, body: { reason: 'HARASSMENT' } })).status, 200);

  const queue = (await request('/posts/admin/reports?status=OPEN', { as: admin })).body.reports;
  const item = queue.find(r => r.id === onComment.body.report.id);
  assert.equal(item.comment.text, 'Bình luận xấu cần báo cáo');
  assert.equal(item.post.id, id);
  await request(`/posts/admin/reports/${item.id}/resolve`, { method: 'POST', as: admin, body: { action: 'HIDE' } });
  assert.deepEqual((await list(reporter, id)).body.comments.map(c => c.text), []);
  assert.ok(await Post.exists({ _id: id, hiddenAt: null }), 'ẩn bình luận không được ẩn cả bài');
  assert.equal((await PostReport.findById(onPost.body.report.id).lean()).status, 'OPEN', 'báo cáo bài vẫn mở');
});
