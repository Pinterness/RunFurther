// Ảnh đại diện (P29): hình có sẵn, ký tải lên Cloudinary, xác nhận chữ ký phản hồi, xóa ảnh, Super Admin gỡ ảnh.
// Chạy trên MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật và không gọi Cloudinary thật:
// mọi request tới api.cloudinary.com bị chặn bằng fetch giả.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = 'isolated-avatar-test-secret';

const { app } = require('../../src/backend/server');
const User = require('../../src/backend/models/User');
const { AVATAR_PRESETS } = require('../../src/lib/avatarPresets.cjs');
const { createBackendHarness } = require('../helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_avatar' });
const { request, createUser } = harness;

before(() => harness.start());
after(() => harness.stop());

test('tài khoản mới chưa có ảnh: avatar là null, /auth/me trả avatarUrl null', async () => {
  const user = await createUser();
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar ?? null, null);
  const me = await request('/auth/me', { as: user });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.avatarUrl, null);
  assert.equal(me.body.user.avatar, null);
});

test('chưa đăng nhập thì không chọn được hình có sẵn (401)', async () => {
  const res = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId: AVATAR_PRESETS[0].id } });
  assert.equal(res.status, 401);
});

test('chọn hình có sẵn trong danh sách thì lưu mã hình, trả đường dẫn /avatars/<mã>.svg', async () => {
  const user = await createUser();
  const presetId = AVATAR_PRESETS[2].id;
  const res = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId }, as: user });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.avatarUrl, `/avatars/${presetId}.svg`);
  assert.deepEqual(res.body.user.avatar, { kind: 'preset', presetId });

  const me = await request('/auth/me', { as: user });
  assert.equal(me.body.user.avatarUrl, `/avatars/${presetId}.svg`);

  // DB chỉ giữ loại và mã hình: không có file, không có Buffer, không có đường dẫn ảnh của Cloudinary.
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar.kind, 'preset');
  assert.equal(stored.avatar.presetId, presetId);
  assert.ok(stored.avatar.updatedAt instanceof Date);
  for (const value of Object.values(stored.avatar)) assert.ok(!Buffer.isBuffer(value) && !(value?._bsontype === 'Binary'));
  assert.equal(stored.avatar.publicId, undefined);
});

test('mã hình ngoài danh sách trắng thì 400 và không đổi gì', async () => {
  const user = await createUser();
  for (const presetId of ['../../etc/passwd', 'khong-co', '', 123, null, '__proto__', 'constructor', `${AVATAR_PRESETS[0].id}.svg`]) {
    const res = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId }, as: user });
    assert.equal(res.status, 400, JSON.stringify(presetId));
    assert.equal(res.body.code, 'AVATAR_INVALID');
  }
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar ?? null, null);
});

test('bộ hình có sẵn: 12 mã khác nhau, có nhãn tiếng Việt, mỗi mã có file SVG không chứa script', () => {
  assert.equal(AVATAR_PRESETS.length, 12);
  assert.equal(new Set(AVATAR_PRESETS.map(p => p.id)).size, 12);
  for (const { id, label } of AVATAR_PRESETS) {
    assert.match(id, /^[a-z0-9-]+$/);
    assert.ok(label.trim().length > 2, id);
    const svg = fs.readFileSync(path.join(__dirname, '../../public/avatars', `${id}.svg`), 'utf8');
    assert.match(svg, /^<svg[\s>]/);
    assert.doesNotMatch(svg, /<script|on\w+=|href=["']?(?!#)/i, id);
  }
});
