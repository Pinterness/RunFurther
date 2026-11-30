// Token cũ mất hiệu lực khi mật khẩu đổi (P19 task 1). Mỗi tài khoản có passwordChangedAt; token mang dấu phiên bản pwv
// là giá trị passwordChangedAt lúc đọc mật khẩu. pwv không khớp giá trị hiện tại thì verifyUserToken trả 401 với mã
// AUTH_TOKEN_REVOKED. Chạy trên MongoDB trong bộ nhớ.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'isolated-account-session-test-secret';

const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const { signAccessToken } = require('../src/backend/services/authToken');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_account_session' });
const { request, createUser } = harness;

before(harness.start);
after(harness.stop);

const nowSeconds = () => Math.floor(Date.now() / 1000);
const tokenAt = (userId, iat) => jwt.sign({ sub: userId, iat }, process.env.JWT_SECRET);

test('tài khoản mới có passwordChangedAt rỗng và mustChangePassword false; token vẫn dùng được', async () => {
  const user = await createUser();
  const saved = await User.findById(user.id).lean();
  assert.equal(saved.passwordChangedAt ?? null, null);
  assert.equal(saved.mustChangePassword, false);
  assert.equal((await request('/auth/me', { as: user })).status, 200);
});

test('token cấp trước khi đổi mật khẩu bị 401 AUTH_TOKEN_REVOKED; token cấp sau vẫn dùng được', async () => {
  const user = await createUser();
  const oldToken = tokenAt(user.id, nowSeconds() - 60);
  await User.updateOne({ _id: user.id }, { $set: { passwordChangedAt: new Date() } });

  const rejected = await request('/auth/me', { as: { token: oldToken } });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.body.code, 'AUTH_TOKEN_REVOKED');

  const fresh = signAccessToken(await User.findById(user.id));
  assert.equal((await request('/auth/me', { as: { token: fresh } })).status, 200);
});

test('token cấp cùng giây nhưng trước lúc đổi mật khẩu cũng bị từ chối', async () => {
  // iat của JWT tính bằng giây, còn passwordChangedAt tính bằng mili giây: so ở mức giây mà dùng "<" thì token cũ cấp
  // trong cùng giây với lúc đổi sẽ lọt qua.
  const user = await createUser();
  const changedAt = new Date(Math.floor(Date.now() / 1000) * 1000 + 500);
  const sameSecond = tokenAt(user.id, Math.floor(changedAt.getTime() / 1000));
  await User.updateOne({ _id: user.id }, { $set: { passwordChangedAt: changedAt } });
  assert.equal((await request('/auth/me', { as: { token: sameSecond } })).status, 401);

  const fresh = signAccessToken(await User.findById(user.id));
  assert.equal(jwt.decode(fresh).pwv, changedAt.getTime(), 'token mới mang đúng mốc đổi mật khẩu hiện tại');
  assert.equal((await request('/auth/me', { as: { token: fresh } })).status, 200);
});

test('tài khoản đã có mốc đổi mật khẩu thì token không mang dấu phiên bản bị từ chối, dù iat ở sau mốc', async () => {
  const user = await createUser();
  const second = nowSeconds();
  await User.updateOne({ _id: user.id }, { $set: { passwordChangedAt: new Date(second * 1000) } });
  assert.equal((await request('/auth/me', { as: { token: tokenAt(user.id, second + 5) } })).status, 401);
  assert.equal((await request('/auth/me', { as: { token: signAccessToken(await User.findById(user.id)) } })).status, 200);
});

test('route Super Admin cũng chặn token cũ, vì mọi route đi qua verifyUserToken', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN' });
  const oldToken = tokenAt(admin.id, nowSeconds() - 60);
  await User.updateOne({ _id: admin.id }, { $set: { passwordChangedAt: new Date() } });
  const rejected = await request('/admin/platform/overview', { as: { token: oldToken } });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.body.code, 'AUTH_TOKEN_REVOKED');
});

test('MongoDB lỗi lúc kiểm token thì trả 500, không trả 401 (401 làm client xóa token và đăng xuất người dùng)', async () => {
  const user = await createUser();
  const original = User.findById;
  User.findById = () => ({ select: () => Promise.reject(new Error('mất kết nối MongoDB')) });
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal((await request('/auth/me', { as: user })).status, 500);
    // requireEventRoles gọi verifyUserToken với callback riêng: lỗi cũng phải thành 500, không lọt sang bước kiểm quyền.
    assert.equal((await request('/staff/events/507f1f77bcf86cd799439011/search?q=a', { as: user })).status, 500);
  } finally {
    User.findById = original;
    console.error = quiet;
  }
  assert.equal((await request('/auth/me', { as: user })).status, 200);
});

test('đăng nhập chạy song song lúc đổi mật khẩu: token ký từ bản đọc cũ bị từ chối dù ký sau lúc đổi (chuyên gia, A1)', async () => {
  const user = await createUser();
  const stale = await User.findById(user.id); // login đã đọc tài khoản và so mật khẩu cũ
  await User.updateOne({ _id: user.id }, { $set: { passwordChangedAt: new Date() } }); // người dùng đổi mật khẩu
  await new Promise(resolve => setTimeout(resolve, 1100)); // login ký token ở giây sau lúc đổi
  const rejected = await request('/auth/me', { as: { token: signAccessToken(stale) } });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.body.code, 'AUTH_TOKEN_REVOKED');
});

test('hai lần thu hồi trong cùng một giây: token cấp sau lần đầu vẫn bị lần sau thu hồi', async () => {
  const user = await createUser();
  const first = new Date(Math.floor(Date.now() / 1000) * 1000 + 100);
  await User.updateOne({ _id: user.id }, { $set: { passwordChangedAt: first } });
  const token = signAccessToken(await User.findById(user.id));
  assert.equal((await request('/auth/me', { as: { token } })).status, 200);
  await User.updateOne({ _id: user.id }, { $set: { passwordChangedAt: new Date(first.getTime() + 300) } }); // bị khóa
  assert.equal((await request('/auth/me', { as: { token } })).status, 401);
});
