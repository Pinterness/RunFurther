// Người dùng tự đổi mật khẩu: PATCH /api/auth/password (P19 task 2). Sai mật khẩu hiện tại trả 400 chứ không phải 401,
// vì client gặp 401 là xóa token và đăng xuất (lib/clientApi.js), trong khi gõ nhầm mật khẩu không có nghĩa là phiên
// đăng nhập hỏng. Chạy trên MongoDB trong bộ nhớ.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

process.env.JWT_SECRET = 'isolated-account-password-test-secret';

const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const chatNotifier = require('../src/backend/services/chatNotifier');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_account_password' });
const { request, createUser } = harness;

before(harness.start);
after(harness.stop);

const CURRENT = 'mat-khau-hien-tai';
const change = (user, body) => request('/auth/password', { method: 'PATCH', as: user, body });
const login = (email, password) => request('/auth/login', { method: 'POST', body: { email, password } });

// Người dùng có mật khẩu thật (bcrypt 4 vòng cho test nhanh), token cấp từ trước.
async function userWithPassword(extra = {}) {
  const user = await createUser();
  await User.updateOne({ _id: user.id }, { $set: { passwordHash: await bcrypt.hash(CURRENT, 4), ...extra } });
  return user;
}

test('chưa đăng nhập thì 401', async () => {
  const response = await request('/auth/password', { method: 'PATCH', body: { currentPassword: CURRENT, newPassword: 'mat-khau-moi-1' } });
  assert.equal(response.status, 401);
});

test('sai mật khẩu hiện tại thì 400 AUTH_PASSWORD_WRONG, mật khẩu không đổi', async () => {
  const user = await userWithPassword();
  const response = await change(user, { currentPassword: 'sai-mat-khau', newPassword: 'mat-khau-moi-1' });
  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'AUTH_PASSWORD_WRONG');
  assert.match(response.body.message, /Mật khẩu hiện tại không đúng/);
  assert.equal((await login(user.email, CURRENT)).status, 200);
});

test('mật khẩu mới ngắn hơn 8 ký tự thì 400 AUTH_PASSWORD_WEAK', async () => {
  const user = await userWithPassword();
  const response = await change(user, { currentPassword: CURRENT, newPassword: '1234567' });
  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'AUTH_PASSWORD_WEAK');
  assert.match(response.body.message, /8 ký tự/);
});

test('mật khẩu mới trùng mật khẩu hiện tại thì 400 AUTH_PASSWORD_UNCHANGED', async () => {
  const user = await userWithPassword();
  const response = await change(user, { currentPassword: CURRENT, newPassword: CURRENT });
  assert.equal(response.status, 400);
  assert.equal(response.body.code, 'AUTH_PASSWORD_UNCHANGED');
});

test('thiếu trường hoặc sai kiểu thì 400, không làm sập server', async () => {
  const user = await userWithPassword();
  for (const body of [{}, { currentPassword: CURRENT }, { currentPassword: CURRENT, newPassword: 12345678 }, { currentPassword: ['x'], newPassword: 'mat-khau-moi-1' }]) {
    assert.equal((await change(user, body)).status, 400, JSON.stringify(body));
  }
});

test('đổi đúng: trả token mới, mật khẩu mới đăng nhập được, mật khẩu cũ và token cũ hết dùng được', async () => {
  const user = await userWithPassword({ mustChangePassword: true });
  const kicked = [];
  chatNotifier.register({ disconnectUser: id => kicked.push(String(id)) });
  let response;
  try { response = await change(user, { currentPassword: CURRENT, newPassword: 'mat-khau-moi-1' }); } finally { chatNotifier.reset(); }
  assert.equal(response.status, 200);
  assert.deepEqual(kicked, [user.id], 'socket chat mở bằng token cũ phải bị ngắt');
  assert.equal(typeof response.body.token, 'string');
  assert.equal(response.body.user.email, user.email);
  assert.equal(response.body.user.mustChangePassword, false);

  const saved = await User.findById(user.id).lean();
  assert.ok(saved.passwordChangedAt instanceof Date);
  assert.equal(saved.mustChangePassword, false);

  assert.equal((await login(user.email, 'mat-khau-moi-1')).status, 200);
  assert.equal((await login(user.email, CURRENT)).status, 401);
  const stale = await request('/auth/me', { as: user });
  assert.equal(stale.status, 401);
  assert.equal(stale.body.code, 'AUTH_TOKEN_REVOKED');
  assert.equal((await request('/auth/me', { as: { token: response.body.token } })).status, 200);
});

test('đoán mật khẩu hiện tại quá 5 lần trong 15 phút thì 429 tiếng Việt; tài khoản khác không bị ảnh hưởng', async () => {
  const user = await userWithPassword(), other = await userWithPassword();
  for (let i = 0; i < 5; i += 1) assert.equal((await change(user, { currentPassword: 'doan-sai-' + i, newPassword: 'mat-khau-moi-1' })).status, 400);
  const blocked = await change(user, { currentPassword: CURRENT, newPassword: 'mat-khau-moi-1' });
  assert.equal(blocked.status, 429);
  assert.doesNotMatch(blocked.body.message, /^[\x00-\x7F]*$/, 'thông báo 429 phải là tiếng Việt');
  assert.equal((await change(other, { currentPassword: 'doan-sai', newPassword: 'mat-khau-moi-1' })).status, 400);
});
