// Đặt lại mật khẩu cho đúng một tài khoản (scripts/setUserPassword.js), dùng để đóng tài khoản Super Admin của bộ seed
// cũ có mật khẩu công khai. Chạy trên MongoDB trong bộ nhớ.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const { setUserPassword } = require('../scripts/setUserPassword');

let replSet;
before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('runfurther_set_password'));
});
after(async () => { await mongoose.disconnect(); await replSet.stop(); });

const users = () => mongoose.connection.db.collection('users');
const NEW_PASSWORD = 'mat-khau-moi-rat-dai-2026';

test('chạy thử không ghi gì; chạy thật đổi đúng tài khoản đó, mật khẩu cũ hết dùng được', async () => {
  const old = await bcrypt.hash('admin123456', 4);
  await users().insertMany([
    { email: 'admin@runfurther.vn', passwordHash: old, systemRole: 'SUPER_ADMIN', status: 'ACTIVE', mustChangePassword: true },
    { email: 'khac@example.com', passwordHash: old, systemRole: 'RUNNER', status: 'ACTIVE' },
  ]);

  const dry = await setUserPassword({ email: 'ADMIN@runfurther.vn ' });
  assert.deepEqual(dry, { mode: 'DRY_RUN', systemRole: 'SUPER_ADMIN', status: 'ACTIVE' });
  assert.equal((await users().findOne({ email: 'admin@runfurther.vn' })).passwordHash, old);

  await setUserPassword({ email: 'admin@runfurther.vn', password: NEW_PASSWORD, apply: true });
  const admin = await users().findOne({ email: 'admin@runfurther.vn' });
  assert.equal(await bcrypt.compare('admin123456', admin.passwordHash), false);
  assert.equal(await bcrypt.compare(NEW_PASSWORD, admin.passwordHash), true);
  assert.ok(admin.passwordChangedAt instanceof Date, 'phải đặt passwordChangedAt để token cũ mất hiệu lực');
  assert.ok(Date.now() - admin.passwordChangedAt.getTime() < 60_000);
  assert.equal(admin.mustChangePassword, false, 'mật khẩu do người vận hành đặt không còn là mật khẩu tạm');
  assert.equal((await users().findOne({ email: 'khac@example.com' })).passwordHash, old, 'tài khoản khác không bị đổi');
});

test('mật khẩu mới ngắn, thiếu email hay email không tồn tại thì dừng, không ghi gì', async () => {
  const before = await users().find().toArray();
  await assert.rejects(setUserPassword({ email: 'admin@runfurther.vn', password: 'ngan-qua', apply: true }), /16/);
  await assert.rejects(setUserPassword({ email: '', password: NEW_PASSWORD, apply: true }), /email/);
  await assert.rejects(setUserPassword({ email: 'khong-co@example.com', password: NEW_PASSWORD, apply: true }), /Không có tài khoản/);
  assert.deepEqual(await users().find().toArray(), before);
});
