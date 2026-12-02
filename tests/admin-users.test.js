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
  // P29 thêm 4 khóa ảnh đại diện để Super Admin xem và gỡ ảnh không phù hợp; không có mã ảnh Cloudinary.
  assert.deepEqual(Object.keys(item).sort(), ['avatarKind', 'avatarRemovedAt', 'avatarTheme', 'avatarUrl', 'createdAt', 'email', 'fullName', 'id', 'mustChangePassword', 'status', 'statusChangedAt', 'statusReason', 'systemRole']);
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

// Đặt lại mật khẩu (P19 task 4): không gửi mail, Super Admin nhận mật khẩu tạm đúng một lần để báo cho người dùng.
const resetPassword = (as, id) => request(`/admin/platform/users/${id}/reset-password`, { method: 'POST', as });

test('đặt lại mật khẩu: trả mật khẩu tạm 12 ký tự một lần, mật khẩu cũ và token cũ hết dùng, đăng nhập báo phải đổi', async () => {
  const runner = await runnerWithPassword();
  const kicked = [];
  chatNotifier.register({ disconnectUser: id => kicked.push(String(id)) });
  let response;
  try {
    // Gọi fetch trực tiếp để đọc header: mật khẩu tạm không được nằm lại trong cache của trình duyệt hay proxy.
    response = await fetch(`${harness.baseUrl()}/admin/platform/users/${runner.id}/reset-password`, { method: 'POST', headers: { Authorization: `Bearer ${admin.token}` } });
  } finally { chatNotifier.reset(); }
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.match(body.temporaryPassword, /^[A-Za-z0-9_-]{12}$/);
  assert.equal(body.user.mustChangePassword, true);
  assert.deepEqual(kicked, [runner.id]);

  const saved = await User.findById(runner.id).select('+passwordHash').lean();
  assert.notEqual(saved.passwordHash, body.temporaryPassword, 'chỉ lưu bản băm');
  assert.equal(saved.mustChangePassword, true);
  // Dấu vết: Super Admin nào đặt lại mật khẩu, lúc nào (đặt lại rồi đăng nhập thay người khác thì vẫn truy được).
  assert.equal(String(saved.passwordResetBy), admin.id);
  assert.ok(saved.passwordResetAt instanceof Date);

  assert.equal((await login(runner.email)).status, 401);
  const stale = await request('/auth/me', { as: runner });
  assert.equal(stale.status, 401);
  assert.equal(stale.body.code, 'AUTH_TOKEN_REVOKED');
  const temp = await login(runner.email, body.temporaryPassword);
  assert.equal(temp.status, 200);
  assert.equal(temp.body.user.mustChangePassword, true);
  // Server chặn thật, không chỉ trình duyệt: gọi thẳng API khác bằng token của mật khẩu tạm thì bị 403.
  const blocked = await request('/wallet', { as: { token: temp.body.token } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'AUTH_PASSWORD_CHANGE_REQUIRED');
  assert.equal((await request('/auth/me', { as: { token: temp.body.token } })).status, 200);

  // Người dùng tự đổi mật khẩu thì hết bị buộc đổi.
  const changed = await request('/auth/password', { method: 'PATCH', as: { token: temp.body.token }, body: { currentPassword: body.temporaryPassword, newPassword: 'mat-khau-tu-chon-1' } });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.user.mustChangePassword, false);
  assert.equal((await request('/wallet', { as: { token: changed.body.token } })).status, 200);
});

test('mỗi lần đặt lại cho một mật khẩu tạm khác, và server không ghi mật khẩu tạm ra log', async () => {
  const runner = await createUser();
  const logged = [];
  const originals = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    originals[level] = console[level];
    console[level] = (...args) => { logged.push(args.map(String).join(' ')); };
  }
  let first, second;
  try {
    first = await resetPassword(admin, runner.id);
    second = await resetPassword(admin, runner.id);
  } finally { Object.assign(console, originals); }
  assert.equal(first.status, 200);
  assert.notEqual(first.body.temporaryPassword, second.body.temporaryPassword);
  for (const password of [first.body.temporaryPassword, second.body.temporaryPassword]) {
    assert.ok(!logged.some(line => line.includes(password)), 'mật khẩu tạm lọt vào log');
  }
});

test('đặt lại mật khẩu: không cho với chính mình, Super Admin khác hay người không phải Super Admin', async () => {
  const runner = await createUser(), otherAdmin = await createUser({ role: 'SUPER_ADMIN' });
  const self = await resetPassword(admin, admin.id);
  assert.equal(self.status, 403);
  assert.match(self.body.message, /chính tài khoản của bạn/);
  assert.equal((await resetPassword(admin, otherAdmin.id)).status, 403);
  assert.equal((await resetPassword(runner, otherAdmin.id)).status, 403);
  assert.equal((await resetPassword(admin, '507f1f77bcf86cd799439011')).status, 404);
  assert.equal((await User.findById(otherAdmin.id).lean()).mustChangePassword, false);
});

test('tài khoản đang bị khóa thì không đặt lại mật khẩu được: 409, mật khẩu giữ nguyên', async () => {
  const runner = await runnerWithPassword();
  assert.equal((await setStatus(admin, runner.id, { status: 'BANNED', reason: 'Khóa trước' })).status, 200);
  const response = await resetPassword(admin, runner.id);
  assert.equal(response.status, 409);
  assert.equal(response.body.code, 'USER_ADMIN_LOCKED');
  assert.match(response.body.message, /mở khóa/);
  assert.equal((await User.findById(runner.id).lean()).mustChangePassword, false);
});

test('vai trò đổi thành Super Admin giữa lúc kiểm và lúc ghi thì 409 USER_ADMIN_CONFLICT, không phải mã lỗi quyền', async () => {
  const target = await createUser({ role: 'SUPER_ADMIN' });
  const original = User.findById;
  // Lúc kiểm vẫn thấy RUNNER (vai trò cũ); lúc ghi, bộ lọc systemRole ≠ SUPER_ADMIN không khớp.
  User.findById = id => (String(id) === target.id ? { select: () => ({ lean: async () => ({ systemRole: 'RUNNER', status: 'ACTIVE' }) }) } : original.call(User, id));
  try {
    const response = await setStatus(admin, target.id, { status: 'BANNED', reason: 'thử' });
    assert.equal(response.status, 409);
    assert.equal(response.body.code, 'USER_ADMIN_CONFLICT');
  } finally { User.findById = original; }
});
