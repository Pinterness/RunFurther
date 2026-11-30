// Super Admin xem danh sách, khóa và mở tài khoản (P19 task 3). Khóa thì token đang dùng chết ngay ở request kế tiếp,
// đăng nhập bị từ chối bằng câu tiếng Việt; mở khóa thì đăng nhập lại được nhưng token cũ vẫn không dùng lại được.
// Chạy trên MongoDB trong bộ nhớ.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

process.env.JWT_SECRET = 'isolated-admin-users-test-secret';

const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const chatNotifier = require('../src/backend/services/chatNotifier');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_admin_users' });
const { request, createUser } = harness;
const PASSWORD = 'mat-khau-cua-runner';
let admin;

before(async () => {
  await harness.start();
  admin = await createUser({ role: 'SUPER_ADMIN' });
});
after(harness.stop);

const list = (as, query = '') => request('/admin/platform/users' + query, { as });
const setStatus = (as, id, body) => request(`/admin/platform/users/${id}/status`, { method: 'PATCH', as, body });
const login = (email, password = PASSWORD) => request('/auth/login', { method: 'POST', body: { email, password } });

async function runnerWithPassword(options) {
  const user = await createUser(options);
  await User.updateOne({ _id: user.id }, { $set: { passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  return user;
}

test('chỉ SUPER_ADMIN gọi được: chưa đăng nhập 401, RUNNER và ORGANIZER 403', async () => {
  const runner = await createUser(), organizer = await createUser({ role: 'ORGANIZER' });
  assert.equal((await list(undefined)).status, 401);
  for (const user of [runner, organizer]) {
    assert.equal((await list(user)).status, 403);
    assert.equal((await setStatus(user, runner.id, { status: 'BANNED', reason: 'thử' })).status, 403);
  }
});

test('danh sách tìm theo email hoặc tên, 20 mỗi trang, không lộ passwordHash', async () => {
  for (let i = 0; i < 22; i += 1) await createUser({ fullName: `Nguyễn Tìm Kiếm ${i}` });
  const first = await list(admin, '?q=tìm kiếm');
  assert.equal(first.status, 200);
  assert.equal(first.body.total, 22);
  assert.equal(first.body.users.length, 20);
  assert.equal(first.body.page, 1);
  const second = await list(admin, '?q=t%C3%ACm%20ki%E1%BA%BFm&page=2');
  assert.equal(second.body.users.length, 2);

  const item = first.body.users[0];
  assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'email', 'fullName', 'id', 'mustChangePassword', 'status', 'statusChangedAt', 'statusReason', 'systemRole']);
  assert.doesNotMatch(JSON.stringify(first.body), /passwordHash|unused-test-hash/);

  const byEmail = await list(admin, '?q=' + encodeURIComponent(admin.email.toUpperCase()));
  assert.deepEqual(byEmail.body.users.map(user => user.id), [admin.id]);
  // Ký tự đặc biệt của regex được hiểu theo nghĩa đen, nên ".*" không khớp mọi tài khoản.
  assert.equal((await list(admin, '?q=' + encodeURIComponent('.*'))).body.total, 0);
});

test('khóa: token đang dùng bị 401 AUTH_ACCOUNT_LOCKED, đăng nhập bị từ chối bằng câu tiếng Việt, socket chat bị ngắt', async () => {
  const runner = await runnerWithPassword();
  assert.equal((await request('/auth/me', { as: runner })).status, 200);

  const kicked = [];
  chatNotifier.register({ disconnectUser: id => kicked.push(String(id)) });
  let response;
  try { response = await setStatus(admin, runner.id, { status: 'BANNED', reason: '  Spam tin nhắn lừa đảo  ' }); } finally { chatNotifier.reset(); }
  assert.equal(response.status, 200);
  assert.equal(response.body.user.status, 'BANNED');
  assert.equal(response.body.user.statusReason, 'Spam tin nhắn lừa đảo');
  assert.deepEqual(kicked, [runner.id]);

  const saved = await User.findById(runner.id).lean();
  assert.equal(String(saved.statusChangedBy), admin.id);
  assert.ok(saved.statusChangedAt instanceof Date);
  assert.ok(saved.passwordChangedAt instanceof Date, 'khóa thì đặt luôn passwordChangedAt để token cũ chết');

  const me = await request('/auth/me', { as: runner });
  assert.equal(me.status, 401);
  assert.equal(me.body.code, 'AUTH_ACCOUNT_LOCKED');
  assert.match(me.body.message, /bị khóa/);

  const denied = await login(runner.email);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, 'AUTH_ACCOUNT_LOCKED');
  assert.match(denied.body.message, /bị khóa/);
  // Sai mật khẩu thì vẫn chỉ báo sai mật khẩu, không để lộ là tài khoản đang bị khóa.
  assert.equal((await login(runner.email, 'sai-mat-khau')).status, 401);
});

test('mở khóa: đăng nhập lại được, nhưng token cấp trước lúc khóa vẫn không dùng lại được', async () => {
  const runner = await runnerWithPassword();
  assert.equal((await setStatus(admin, runner.id, { status: 'BANNED', reason: 'Khóa thử' })).status, 200);
  const opened = await setStatus(admin, runner.id, { status: 'ACTIVE', reason: 'Đã xác minh chủ tài khoản' });
  assert.equal(opened.status, 200);
  assert.equal(opened.body.user.status, 'ACTIVE');

  const relogin = await login(runner.email);
  assert.equal(relogin.status, 200);
  assert.equal((await request('/auth/me', { as: { token: relogin.body.token } })).status, 200);
  const stale = await request('/auth/me', { as: runner });
  assert.equal(stale.status, 401);
  assert.equal(stale.body.code, 'AUTH_TOKEN_REVOKED');
});

test('không tự khóa mình, không khóa Super Admin khác', async () => {
  const self = await setStatus(admin, admin.id, { status: 'BANNED', reason: 'thử' });
  assert.equal(self.status, 403);
  assert.equal(self.body.code, 'USER_ADMIN_FORBIDDEN');
  assert.match(self.body.message, /chính tài khoản của bạn/);
  const otherAdmin = await createUser({ role: 'SUPER_ADMIN' });
  const other = await setStatus(admin, otherAdmin.id, { status: 'BANNED', reason: 'thử' });
  assert.equal(other.status, 403);
  assert.equal(other.body.code, 'USER_ADMIN_FORBIDDEN');
  assert.equal((await User.findById(otherAdmin.id).lean()).status, 'ACTIVE');
  assert.equal((await request('/auth/me', { as: otherAdmin })).status, 200);
});

test('trạng thái lạ, thiếu lý do, lý do quá 1000 ký tự hay id sai thì 400; id không tồn tại thì 404', async () => {
  const runner = await createUser();
  for (const body of [{ status: 'DELETED', reason: 'x' }, { status: 'BANNED' }, { status: 'BANNED', reason: '   ' }, { status: 'BANNED', reason: 'x'.repeat(1001) }]) {
    const response = await setStatus(admin, runner.id, body);
    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 60));
    assert.equal(response.body.code, 'USER_ADMIN_INVALID');
  }
  assert.equal((await setStatus(admin, 'khong-phai-id', { status: 'BANNED', reason: 'x' })).status, 400);
  assert.equal((await setStatus(admin, '507f1f77bcf86cd799439011', { status: 'BANNED', reason: 'x' })).status, 404);
  assert.equal((await User.findById(runner.id).lean()).status, 'ACTIVE');
});
