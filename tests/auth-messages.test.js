// Thông báo đăng ký, đăng nhập và kiểm token đều bằng tiếng Việt (P19 task 5, G03). Mã HTTP giữ nguyên như trước khi
// dịch. Câu chỉ toàn ký tự ASCII bị coi là còn tiếng Anh, vì câu tiếng Việt nào ở đây cũng có dấu.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'isolated-auth-messages-test-secret';

const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_auth_messages' });
const { request, createUser } = harness;

before(harness.start);
after(harness.stop);

function assertVietnamese(response, status, label) {
  assert.equal(response.status, status, label);
  assert.equal(typeof response.body?.message, 'string', label);
  assert.doesNotMatch(response.body.message, /^[\x00-\x7F]*$/, `${label}: "${response.body.message}" vẫn là tiếng Anh`);
}

const register = body => request('/auth/register', { method: 'POST', body });
const login = body => request('/auth/login', { method: 'POST', body });

test('đăng ký: thiếu thông tin 400, mật khẩu ngắn 400, email đã có 409, đều tiếng Việt', async () => {
  const existing = await createUser();
  assertVietnamese(await register({ email: 'moi@test.local', password: 'mat-khau-dai' }), 400, 'thiếu họ tên');
  const short = await register({ email: 'moi@test.local', password: '1234567', fullName: 'Người Mới' });
  assertVietnamese(short, 400, 'mật khẩu ngắn');
  assert.match(short.body.message, /8 ký tự/);
  assertVietnamese(await register({ email: existing.email, password: 'mat-khau-dai', fullName: 'Trùng Email', profile: {} }), 409, 'email đã có');
});

test('đăng nhập: thiếu thông tin 400, sai email hoặc mật khẩu 401, đều tiếng Việt', async () => {
  assertVietnamese(await login({ email: 'ai@test.local' }), 400, 'thiếu mật khẩu');
  assertVietnamese(await login({ email: 'khong-co@test.local', password: 'sai-mat-khau' }), 401, 'sai thông tin');
});

test('kiểm token: thiếu token, token hỏng, tài khoản không còn, token cũ đều 401 tiếng Việt', async () => {
  assertVietnamese(await request('/auth/me'), 401, 'thiếu token');
  assertVietnamese(await request('/auth/me', { as: { token: 'khong-phai-jwt' } }), 401, 'token hỏng');
  const gone = await createUser();
  await User.deleteOne({ _id: gone.id });
  assertVietnamese(await request('/auth/me', { as: gone }), 401, 'tài khoản đã xóa');

  // Token cũ sau khi bị khóa rồi mở lại: câu báo không được chỉ nói "mật khẩu vừa đổi".
  const reopened = await createUser();
  const old = jwt.sign({ sub: reopened.id, iat: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET);
  await User.updateOne({ _id: reopened.id }, { $set: { passwordChangedAt: new Date() } });
  const stale = await request('/auth/me', { as: { token: old } });
  assertVietnamese(stale, 401, 'token cũ');
  assert.match(stale.body.message, /bị khóa/);
});

test('máy chủ thiếu JWT_SECRET thì kiểm token trả 500 với câu tiếng Việt', async () => {
  const user = await createUser();
  const secret = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  try {
    assertVietnamese(await request('/auth/me', { as: user }), 500, 'thiếu JWT_SECRET');
  } finally { process.env.JWT_SECRET = secret; }
});
