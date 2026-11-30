// Token cũ mất hiệu lực khi mật khẩu đổi (P19 task 1). Mỗi tài khoản có passwordChangedAt; token nào cấp trước mốc đó
// (iat nhỏ hơn) bị verifyUserToken trả 401 với mã AUTH_TOKEN_REVOKED. Chạy trên MongoDB trong bộ nhớ.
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
  assert.ok(jwt.decode(fresh).iat * 1000 > changedAt.getTime(), 'token mới phải có iat sau mốc đổi mật khẩu');
  assert.equal((await request('/auth/me', { as: { token: fresh } })).status, 200);
});

test('mốc đổi mật khẩu rơi đúng đầu giây: token có iat bằng đúng giây đó vẫn bị từ chối', async () => {
  // Không phân biệt được token này cấp trước hay sau lúc đổi, nên phải từ chối; token mới do server ký luôn ở giây sau.
  const user = await createUser();
  const second = nowSeconds();
  await User.updateOne({ _id: user.id }, { $set: { passwordChangedAt: new Date(second * 1000) } });
  assert.equal((await request('/auth/me', { as: { token: tokenAt(user.id, second) } })).status, 401);
  assert.equal((await request('/auth/me', { as: { token: tokenAt(user.id, second + 1) } })).status, 200);
});

test('route Super Admin cũng chặn token cũ, vì mọi route đi qua verifyUserToken', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN' });
  const oldToken = tokenAt(admin.id, nowSeconds() - 60);
  await User.updateOne({ _id: admin.id }, { $set: { passwordChangedAt: new Date() } });
  const rejected = await request('/admin/platform/overview', { as: { token: oldToken } });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.body.code, 'AUTH_TOKEN_REVOKED');
});
