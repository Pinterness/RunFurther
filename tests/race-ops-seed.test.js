// Chỉ dựng dữ liệu trong MongoDB của backendHarness, không dùng URI từ môi trường.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
process.env.JWT_SECRET = 'race-day-seed-test-secret';
const { app } = require('../src/backend/server');
const { createBackendHarness } = require('./helpers/backendHarness');
const Event = require('../src/backend/models/Event');
const EventAccount = require('../src/backend/models/EventAccount');
const Station = require('../src/backend/models/Station');
const EventCategory = require('../src/backend/models/EventCategory');
const Registration = require('../src/backend/models/Registration');
const Booking = require('../src/backend/models/Booking');
const User = require('../src/backend/models/User');
const { staffRoles } = require('../src/backend/services/staffPolicy');
const { STATION_KINDS } = require('../src/lib/stationKinds.cjs');
const harness = createBackendHarness({ app, dbName: 'runfurther_dev' });
before(harness.start);
after(harness.stop);
const password = 'mat-khau-ngay-dua-thu-2026';

function seedModule() {
  assert.ok(fs.existsSync(require('node:path').join(__dirname, '../scripts/seedRaceDay.js')),
    'Task 11 cần script seedRaceDay có rào chắn DB trước khi kết nối');
  return require('../scripts/seedRaceDay');
}

test('từ chối URI sai host hoặc DB trước mọi kết nối và không lộ mật khẩu', async (t) => {
  const { seedRaceDay, assertDevUri } = seedModule();
  const connect = t.mock.method(mongoose, 'createConnection', () => { throw new Error('Không được kết nối'); });
  const invalid = [undefined, '', 'khong-phai-uri',
    'mongodb+srv://localhost/runfurther_dev',
    'mongodb://db.example.com/runfurther_dev',
    'mongodb://127.0.0.1/production', 'mongodb://localhost/',
    'mongodb://localhost/runfurther_dev_extra',
    'mongodb://localhost/runfurther_dev/khac',
    'mongodb://localhost.evil.example/runfurther_dev',
    'mongodb://localhost@evil.example/runfurther_dev',
    'mongodb://127.0.0.1,evil.example/runfurther_dev',
    'mongodb://127.1/runfurther_dev', 'mongodb://[::1]/runfurther_dev',
    'mongodb://localhost/runfurther_dev?dbName=production',
    'mongodb://localhost/runfurther_dev#production',
    'mongodb://nguoi:mat-khau-bi-mat@evil.example/runfurther_dev'];
  for (const uri of invalid) {
    assert.throws(() => assertDevUri(uri), /127\.0\.0\.1.*localhost.*runfurther_dev/);
    await assert.rejects(seedRaceDay({ uri, password }), error => {
      assert.match(error.message, /127\.0\.0\.1.*localhost.*runfurther_dev/);
      assert.ok(!error.message.includes('mat-khau-bi-mat'));
      return true;
    });
  }
  assert.equal(connect.mock.callCount(), 0);
});

test('chấp nhận URI dev cục bộ và giữ tùy chọn replica set của máy dev', () => {
  const { assertDevUri } = seedModule();
  for (const uri of ['mongodb://127.0.0.1:27017/runfurther_dev?replicaSet=rs0',
    'mongodb://localhost/runfurther_dev',
    'mongodb://nguoi:matkhau@localhost:27017/runfurther_dev?authSource=admin']) {
    assert.doesNotThrow(() => assertDevUri(uri));
  }
});

test('dữ liệu thử có đủ vai trò, trạm đúng loại và 40 vé đã điểm danh dùng được với API ngày đua', async () => {
  const { seedRaceDay } = seedModule();
  const uri = mongoose.connection.getClient().s.url;
  const seeded = await seedRaceDay({ uri, password });
  const event = await Event.findById(seeded.eventId).lean();
  assert.equal(event.status, 'REGISTRATION_CLOSED');
  assert.equal(event.completedAt, null);
  assert.ok(Math.abs(Date.now() - event.dateInfo.raceDate.getTime()) < 60_000);
  const accounts = await EventAccount.find({ eventId: event._id }).lean();
  assert.deepEqual(accounts.map(a => a.accountType).sort(), [...staffRoles].sort());
  const stations = await Station.find({ eventId: event._id }).lean();
  assert.deepEqual(stations.map(s => s.kind).sort(), Object.keys(STATION_KINDS).sort());
  for (const account of accounts.filter(a => STATION_KINDS[a.accountType])) {
    const station = stations.find(s => String(s._id) === String(account.assignment.stationId));
    assert.ok(station);
    assert.equal(station.kind, account.accountType);
    assert.equal(account.assignment.locationName, station.name);
    assert.equal(account.assignment.km, station.km);
  }
  const owner = accounts.find(a => a.accountType === 'EVENT_ADMIN');
  assert.equal(String(owner.userId), String(event.createdBy));
  const login = await harness.request('/auth/login', { method: 'POST', body: { email: seeded.ownerEmail, password } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const registrations = await Registration.find({ eventId: event._id }).lean();
  assert.equal(registrations.length, 40);
  assert.equal(new Set(registrations.map(r => r.bibNumber)).size, 40);
  const checkin = accounts.find(a => a.accountType === 'CHECKIN');
  for (const r of registrations) {
    assert.equal(r.status, 'CHECKED_IN');
    assert.equal(r.logistics.hasCheckedIn, true);
    assert.ok(r.logistics.checkedInAt instanceof Date);
    assert.equal(String(r.logistics.checkedInBy), String(checkin._id));
    assert.equal(r.finishResult, null);
    assert.ok(await User.exists({ _id: r.userId }));
    const booking = await Booking.findById(r.payment.bookingId).lean();
    assert.ok(booking);
    assert.equal(booking.status, 'PAID');
    assert.equal(String(booking.userId), String(r.userId));
    assert.equal(String(booking.eventId), String(event._id));
    assert.equal(String(booking.categoryId), String(r.categoryId));
    assert.ok(await EventCategory.exists({ _id: r.categoryId, eventId: event._id }));
  }
  const base = '/staff/events/' + event._id;
  const timing = accounts.find(a => a.accountType === 'TIMING');
  const headers = { 'x-login-code': timing.loginCode };
  const stats = await harness.request(base + '/race-ops/stats', { headers });
  assert.equal(stats.status, 200, JSON.stringify(stats.body));
  assert.equal(stats.body.categories.reduce((n, c) => n + c.checkedIn, 0), 40);
  assert.equal(stats.body.categories.reduce((n, c) => n + c.started, 0), 0);
  const r = registrations[0];
  const start = await harness.request(base + '/start', { method: 'POST', headers,
    body: { categoryId: String(r.categoryId), wave: r.logistics.wave, startedAt: new Date(Date.now() - 1000).toISOString(), clientId: randomUUID() } });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  const finish = await harness.request(base + '/finish', { method: 'POST', headers,
    body: { bibNumber: r.bibNumber, tappedAt: new Date().toISOString(), clientId: randomUUID() } });
  assert.equal(finish.status, 201, JSON.stringify(finish.body));
  assert.equal(finish.body.registration.finishResult.status, 'FINISHED');
  assert.equal(finish.body.registration.finishResult.chipTime, undefined);
  const snapshot = await Event.findById(event._id).lean();
  await assert.rejects(seedRaceDay({ uri, password }), /đã có.*không ghi đè/i);
  assert.deepEqual(await Event.findById(event._id).lean(), snapshot);
  assert.equal(await Registration.countDocuments({ eventId: event._id }), 40);
  assert.equal(await Event.countDocuments({ slug: event.slug }), 1);
});
