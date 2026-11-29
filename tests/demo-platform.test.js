// Bộ dữ liệu sống cho cả nền tảng (scripts/seedDemoPlatform.js), chạy trên MongoDB trong bộ nhớ qua đúng REST API của
// app: chạy thử không ghi gì, chạy thật dựng đủ các trạng thái giải và tài khoản, chạy lại không nhân đôi, dừng trước
// khi ghi nếu email, tổ chức hay giải "demo" đã thuộc về người khác, và không bao giờ đụng vé của người thật.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
process.env.JWT_SECRET = 'isolated-demo-platform-test-secret';
const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Registration = require('../src/backend/models/Registration');
const Booking = require('../src/backend/models/Booking');
const VolunteerApplication = require('../src/backend/models/VolunteerApplication');
const SupportTicket = require('../src/backend/models/SupportTicket');
const CommunityProfile = require('../src/backend/models/CommunityProfile');
const { createBackendHarness } = require('./helpers/backendHarness');
const { seedDemoPlatform, ACCOUNTS, EVENTS, COMMUNITY, vnAt } = require('../scripts/seedDemoPlatform');

const harness = createBackendHarness({ app, dbName: 'runfurther_demo_platform', monitorCommands: true });
const PASSWORD = 'mat-khau-demo-nen-tang';
const ADMIN = { email: 'quan-tri@test.local', password: 'mat-khau-quan-tri-thu' };
const NOW = new Date();
const DAY = 24 * 3600 * 1000;
const WRITES = new Set(['insert', 'update', 'delete', 'findAndModify', 'create', 'createIndexes', 'drop', 'commitTransaction']);
const SLUG = {
  demPho: 'demo-dem-pho-10k-2026', truongTien: 'demo-nhip-cau-truong-tien-21k', suongSom: 'demo-suong-som-ha-noi-10k-2027',
  quyNhon: 'demo-bien-xanh-quy-nhon-10k', daLat: 'demo-rung-thong-da-lat-trail-2027', boHo: 'demo-bo-ho-xuan-2027',
  vungTau: 'demo-gio-bien-vung-tau-10k', canGio: 'demo-can-gio-rung-ngap-man-half',
};

before(async () => {
  await harness.start();
  await User.create({ email: ADMIN.email, fullName: 'Quản trị thử', passwordHash: await bcrypt.hash(ADMIN.password, 4), systemRole: 'SUPER_ADMIN' });
});
after(harness.stop);

const options = extra => ({ base: harness.baseUrl(), password: PASSWORD, adminEmail: ADMIN.email, adminPassword: ADMIN.password, now: NOW, log: () => {}, ...extra });
const event = slug => Event.findOne({ slug }).lean();
const demoUser = key => User.findOne({ email: `demo.${key}@example.com` }).lean();
const vnClock = date => new Date(new Date(date).getTime() + 7 * 3600 * 1000).toISOString().slice(11, 16);
async function writesDuring(action) {
  const names = [];
  const client = mongoose.connection.getClient();
  const onStart = item => names.push(item.commandName);
  client.on('commandStarted', onStart);
  let outcome;
  try { outcome = await action(); } catch (error) { outcome = error; } finally { client.off('commandStarted', onStart); }
  return { outcome, writes: names.filter(name => WRITES.has(name)) };
}
async function counts() {
  const models = [User, Organization, OrganizerApplication, Event, EventCategory, EventAccount, Registration, Booking, VolunteerApplication, SupportTicket, CommunityProfile];
  return Object.fromEntries(await Promise.all(models.map(async model => [model.modelName, await model.countDocuments()])));
}

test('chạy thử chỉ đọc: báo sẽ tạo gì, không gửi lệnh ghi nào, không cần mật khẩu', async () => {
  const { outcome, writes } = await writesDuring(() => seedDemoPlatform(options({ apply: false, password: undefined, adminPassword: undefined })));
  assert.equal(outcome instanceof Error, false, String(outcome?.message));
  assert.deepEqual(writes, []);
  assert.equal(outcome.mode, 'DRY_RUN');
  assert.ok(outcome.steps.length >= ACCOUNTS.length + EVENTS.length + COMMUNITY.length);
  assert.ok(outcome.steps.every(step => step.result === 'sẽ tạo'), JSON.stringify(outcome.steps.filter(step => step.result !== 'sẽ tạo')));
});

test('chạy thật thiếu tài khoản Super Admin hay mật khẩu ngắn thì dừng trước khi ghi', async () => {
  for (const extra of [{ adminPassword: undefined }, { adminPassword: 'sai-mat-khau-quan-tri' }, { password: 'ngan-qua' }]) {
    const { outcome, writes } = await writesDuring(() => seedDemoPlatform(options({ apply: true, ...extra })));
    assert.ok(outcome instanceof Error, JSON.stringify(extra));
    assert.deepEqual(writes, [], JSON.stringify(extra));
  }
});

test('mốc giờ tròn theo giờ Việt Nam', () => {
  const at = vnAt(new Date('2026-11-29T07:37:12Z'), 2, '05:00');
  assert.equal(at.toISOString(), '2026-11-30T22:00:00.000Z'); // 05:00 ngày 1/12 giờ Việt Nam
});

test('chạy thật dựng đủ các trạng thái; chạy lại không tạo thêm, không sửa gì', async () => {
  const first = await seedDemoPlatform(options({ apply: true }));
  assert.equal(first.mode, 'APPLY');

  const users = await User.find({ email: { $in: ACCOUNTS.map(item => item.email) } }).select('+passwordHash').lean();
  assert.equal(users.length, ACCOUNTS.length);
  assert.ok(await bcrypt.compare(PASSWORD, users[0].passwordHash));
  const statuses = (await OrganizerApplication.find({ userId: { $in: users.map(user => user._id) } }).lean()).map(item => item.status).sort();
  assert.deepEqual(statuses, ['APPROVED', 'APPROVED', 'PENDING', 'REJECTED']);
  const orgs = await Organization.find({ slug: /^demo-/ }).lean();
  assert.equal(orgs.length, 2);
  assert.ok(orgs.every(org => org.type === 'ENTERPRISE' && org.expiresAt == null));

  const expected = {
    [SLUG.demPho]: 'REGISTRATION_OPEN', [SLUG.suongSom]: 'REGISTRATION_OPEN', [SLUG.truongTien]: 'REGISTRATION_CLOSED',
    [SLUG.quyNhon]: 'COMPLETED', [SLUG.daLat]: 'PUBLISHED', [SLUG.boHo]: 'DRAFT', [SLUG.vungTau]: 'CANCELLED', [SLUG.canGio]: 'PUBLISHED',
  };
  for (const [slug, status] of Object.entries(expected)) assert.equal((await event(slug))?.status, status, slug);
  assert.equal((await event(SLUG.canGio)).moderation.state, 'HIDDEN');

  // Giờ tròn: chạy sáng 05:00, chạy đêm 19:30, đóng đăng ký 23:59 (giờ Việt Nam).
  assert.equal(vnClock((await event(SLUG.suongSom)).dateInfo.raceDate), '05:00');
  assert.equal(vnClock((await event(SLUG.demPho)).dateInfo.raceDate), '19:30');
  assert.equal(vnClock((await event(SLUG.suongSom)).dateInfo.registrationEnd), '23:59');

  // Không nhận tiền thật cho giải demo: mọi cự ly của giải đang mở bán đều miễn phí.
  for (const slug of [SLUG.demPho, SLUG.suongSom]) {
    const prices = (await EventCategory.find({ eventId: (await event(slug))._id }).lean()).map(item => item.price);
    assert.ok(prices.every(price => price === 0), `${slug}: ${prices}`);
  }

  // Cự ly kín suất, số đã bán khớp số vé thật.
  const suongSom = await event(SLUG.suongSom);
  const limited = await EventCategory.findOne({ eventId: suongSom._id, code: '5K' }).lean();
  assert.equal(limited.quotaSold, limited.quotaTotal);
  for (const category of await EventCategory.find({ eventId: suongSom._id }).lean()) {
    assert.equal(category.quotaSold, await Registration.countDocuments({ categoryId: category._id }), category.code);
  }

  const truongTien = await event(SLUG.truongTien);
  assert.ok(truongTien.dateInfo.registrationEnd < NOW);
  assert.equal(await Registration.countDocuments({ eventId: truongTien._id, 'logistics.hasCheckedIn': true }), 2);
  assert.equal(await Registration.countDocuments({ eventId: truongTien._id, 'logistics.raceKitIssued': true }), 3);

  // Giải đã chạy xong: kết quả có cả nam và nữ ở mỗi cự ly, hạng 1 của 10K là người nhanh nhất cự ly đó.
  const quyNhon = await event(SLUG.quyNhon);
  assert.ok(quyNhon.dateInfo.raceDate < NOW);
  const finished = await Registration.find({ eventId: quyNhon._id }).populate('categoryId', 'code').lean();
  assert.equal(finished.length, 10);
  assert.ok(finished.every(item => /^\d{1,3}:[0-5]\d:[0-5]\d$/.test(item.finishResult?.chipTime || '')));
  for (const code of ['5K', '10K']) {
    const genders = new Set(finished.filter(item => item.categoryId.code === code).map(item => item.runnerProfile.gender));
    assert.equal(genders.size, 2, `${code}: ${[...genders]}`);
  }
  const tenK = await EventCategory.findOne({ eventId: quyNhon._id, code: '10K' }).lean();
  const results = await harness.request(`/events/${quyNhon.slug}/results?categoryId=${tenK._id}`);
  assert.equal(results.status, 200);
  assert.equal(results.body.results[0].chipTime, '0:44:58');

  const demPho = await event(SLUG.demPho);
  assert.deepEqual((await VolunteerApplication.find({ eventId: demPho._id }).lean()).map(item => item.status).sort(), ['APPROVED', 'PENDING', 'REJECTED']);
  const tickets = await SupportTicket.find({ userId: { $in: users.map(user => user._id) } }).lean();
  assert.deepEqual(tickets.map(item => item.status).sort(), ['CLOSED', 'OPEN']);
  assert.equal(await CommunityProfile.countDocuments({ userId: { $in: users.map(user => user._id) } }), COMMUNITY.length);

  const listed = (await harness.request('/events?upcoming=true&limit=50')).body.events.map(item => item.slug);
  assert.ok(listed.includes(SLUG.suongSom) && listed.includes(SLUG.daLat));
  for (const hidden of [SLUG.boHo, SLUG.vungTau, SLUG.canGio]) assert.ok(!listed.includes(hidden), hidden);

  const before = await counts();
  const second = await seedDemoPlatform(options({ apply: true }));
  assert.deepEqual(await counts(), before);
  assert.ok(second.steps.every(step => step.result === 'có sẵn'), JSON.stringify(second.steps.filter(step => step.result !== 'có sẵn')));
});

test('chạy lại khi giải đang mở đã quá hạn mà còn thiếu vé: mở lại khung giờ rồi đặt đủ vé', async () => {
  const suongSom = await event(SLUG.suongSom);
  const runner = await demoUser('runner04');
  const registration = await Registration.findOne({ eventId: suongSom._id, userId: runner._id }).lean();
  // Giả lập lần chạy trước hỏng: thiếu vé của runner04, và hạn đăng ký đã qua.
  await Promise.all([Registration.deleteOne({ _id: registration._id }), Booking.deleteOne({ _id: registration.payment.bookingId })]);
  await EventCategory.updateOne({ _id: registration.categoryId }, { $inc: { quotaSold: -1 } });
  await Event.updateOne({ _id: suongSom._id }, { $set: { 'dateInfo.registrationStart': new Date(NOW - 5 * DAY), 'dateInfo.registrationEnd': new Date(NOW - DAY) } });

  await seedDemoPlatform(options({ apply: true }));
  assert.ok(await Registration.exists({ eventId: suongSom._id, userId: runner._id }));
  const after = await event(SLUG.suongSom);
  assert.equal(after.status, 'REGISTRATION_OPEN');
  assert.ok(after.dateInfo.registrationEnd > NOW);
});

test('không ghi kết quả vào vé của người thật trong giải demo', async () => {
  const quyNhon = await event(SLUG.quyNhon);
  const demo = await Registration.findOne({ eventId: quyNhon._id }).lean();
  const real = await harness.createUser({ fullName: 'Người Thật' });
  const { _id, finishResult, ...copy } = demo;
  const realTicket = await Registration.create({ ...copy, userId: real.id, bibNumber: demo.bibNumber + 'R', qrToken: demo.qrToken + 'R',
    payment: { ...demo.payment, bookingId: new mongoose.Types.ObjectId() }, runnerProfile: { ...demo.runnerProfile, fullName: 'Người Thật' } });

  await seedDemoPlatform(options({ apply: true }));
  assert.equal((await Registration.findById(realTicket._id).lean()).finishResult?.chipTime ?? null, null);
  await Registration.deleteOne({ _id: realTicket._id });
});

test('giải demo đã thuộc người khác, hay bị Super Admin tạm ngừng, thì dừng trước khi ghi', async () => {
  const boHo = await event(SLUG.boHo);
  const stranger = await harness.createUser({ fullName: 'Chủ giải khác' });
  // createdBy là immutable trong schema nên Mongoose bỏ qua $set; ghi thẳng vào collection để giả lập.
  await Event.collection.updateOne({ _id: boHo._id }, { $set: { createdBy: new mongoose.Types.ObjectId(stranger.id) } });
  let attempt = await writesDuring(() => seedDemoPlatform(options({ apply: true })));
  assert.ok(attempt.outcome instanceof Error);
  assert.match(attempt.outcome.message, new RegExp(SLUG.boHo));
  assert.deepEqual(attempt.writes, []);
  await Event.collection.updateOne({ _id: boHo._id }, { $set: { createdBy: boHo.createdBy } });

  await Event.updateOne({ _id: boHo._id }, { $set: { moderation: { state: 'SUSPENDED', reason: 'Quyết định thật của Super Admin' } } });
  attempt = await writesDuring(() => seedDemoPlatform(options({ apply: true })));
  assert.ok(attempt.outcome instanceof Error);
  assert.match(attempt.outcome.message, /tạm ngừng/);
  assert.deepEqual(attempt.writes, []);
  assert.equal((await event(SLUG.boHo)).moderation.state, 'SUSPENDED');
  await Event.updateOne({ _id: boHo._id }, { $set: { moderation: boHo.moderation } });
});

test('email demo đã bị người khác đăng ký thì dừng trước khi ghi, không đụng tài khoản đó', async () => {
  const email = ACCOUNTS[ACCOUNTS.length - 1].email;
  await User.deleteOne({ email });
  const stranger = await User.create({ email, fullName: 'Người lạ', passwordHash: await bcrypt.hash('mat-khau-nguoi-la-khac', 4) });
  const { outcome, writes } = await writesDuring(() => seedDemoPlatform(options({ apply: true })));
  assert.ok(outcome instanceof Error);
  assert.match(outcome.message, new RegExp(email.replace(/\./g, '\\.')));
  assert.deepEqual(writes, []);
  assert.equal((await User.findById(stranger._id).lean()).fullName, 'Người lạ');
});

test('chỉ nhận email @example.com, slug demo- và tên có (Demo)', () => {
  assert.ok(ACCOUNTS.every(account => /^[a-z0-9.]+@example\.com$/.test(account.email)));
  assert.ok(EVENTS.every(item => item.slug.startsWith('demo-') && /\(Demo\)$/.test(item.name)));
});
