// Giải bị ban tổ chức hủy (status CANCELLED): nhân sự không còn check-in hay phát race-kit cho vé của giải đó.
// Trước đây PATCH status chỉ đổi chữ, vé vẫn quét được (soát 29-11). Thanh toán của giải đã hủy do PR #23 chặn riêng.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
// CI không có .env: test tự đặt khóa ký JWT trước khi nạp server (giống các test chat khác).
process.env.JWT_SECRET = 'isolated-event-cancelled-test-secret';
const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const Registration = require('../src/backend/models/Registration');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_event_cancelled' });
const { request } = harness;
const DAY = 24 * 3600 * 1000;

before(harness.start);
after(harness.stop);

const runnerInfo = { fullName: 'Người Chạy', email: 'runner@test.local', phone: '0900000000', birthday: '1995-04-12', nationality: 'Việt Nam' };

async function openEvent() {
  const owner = await harness.createUser();
  const org = await Organization.create({ name: 'Ban tổ chức thử', slug: 'btc-thu-' + Date.now(), ownerId: owner.id });
  await OrganizerApplication.create({ userId: owner.id, organizationName: 'Ban tổ chức thử', phone: '0900000000', description: 'Test', status: 'APPROVED' });
  const event = await Event.create({
    slug: 'giai-thu-' + Date.now(), name: 'Giải thử', createdBy: owner.id, organizerId: org._id, status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + DAY), raceDate: new Date(Date.now() + 2 * DAY) },
    location: { city: 'Huế', venue: 'Công viên' },
  });
  const category = await EventCategory.create({ eventId: event._id, code: '5K', name: '5K', distance: 5, price: 0, quotaTotal: 10 });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + Date.now(), createdBy: owner.id });
  await EventAccount.create({ eventId: event._id, employeeName: 'Check-in', accountType: 'CHECKIN', loginCode: 'CHK' + Date.now(), createdBy: owner.id });
  await EventAccount.create({ eventId: event._id, employeeName: 'Race-kit', accountType: 'RACE_KIT', loginCode: 'KIT' + Date.now(), createdBy: owner.id });
  return { owner, event, category };
}

// Vé 0đ qua đúng API giữ chỗ rồi xác nhận, như người chạy thật.
async function ticket({ event, category }) {
  const runner = await harness.createUser();
  const hold = await request('/bookings/hold', { method: 'POST', as: runner, body: { eventId: event._id, categoryId: category._id, runnerInfo, paymentMethod: 'WALLET' } });
  assert.equal(hold.status, 201, JSON.stringify(hold.body));
  const confirmed = await request(`/bookings/${hold.body.booking._id}/confirm`, { method: 'POST', as: runner, body: { paymentMethod: 'WALLET' } });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return confirmed.body.registration;
}

const staffCode = async (event, accountType) => (await EventAccount.findOne({ eventId: event._id, accountType }).lean()).loginCode;

test('giải đã hủy thì nhân sự không check-in, không phát race-kit được; giải còn mở thì vẫn làm được', async () => {
  const fixture = await openEvent();
  const [first, second] = [await ticket(fixture), await ticket(fixture)];
  const path = `/staff/events/${fixture.event._id}`;
  const checkin = { 'x-login-code': await staffCode(fixture.event, 'CHECKIN') };
  const kit = { 'x-login-code': await staffCode(fixture.event, 'RACE_KIT') };

  // Đối chứng: lúc giải còn mở, check-in chạy bình thường.
  const before = await request(path + '/checkin', { method: 'POST', headers: checkin, body: { registrationId: first._id } });
  assert.equal(before.status, 200, JSON.stringify(before.body));

  const cancelled = await request(`/admin/events/${fixture.event._id}`, { method: 'PATCH', as: fixture.owner, body: { status: 'CANCELLED' } });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));

  const checkAfter = await request(path + '/checkin', { method: 'POST', headers: checkin, body: { registrationId: second._id } });
  assert.equal(checkAfter.status, 409);
  assert.equal(checkAfter.body.code, 'EVENT_CANCELLED');
  const kitAfter = await request(path + '/race-kit', { method: 'POST', headers: kit, body: { registrationId: first._id } });
  assert.equal(kitAfter.status, 409);
  assert.equal(kitAfter.body.code, 'EVENT_CANCELLED');
  // Chủ giải cũng không nhập kết quả cho giải đã hủy.
  const result = await request(`/admin/events/${fixture.event._id}/registrations/${first._id}/result`, { method: 'PUT', as: fixture.owner, body: { chipTime: '0:25:30' } });
  assert.equal(result.status, 409);
  assert.equal(result.body.code, 'EVENT_CANCELLED');

  const [one, two] = await Promise.all([Registration.findById(first._id).lean(), Registration.findById(second._id).lean()]);
  assert.equal(two.logistics.hasCheckedIn, false);
  assert.equal(one.logistics.raceKitIssued, false);
  assert.equal(one.finishResult?.chipTime ?? null, null);

  // Hủy là trạng thái cuối: chủ giải không đổi ngược để gỡ các lệnh chặn trên (soát 29-11).
  const reopen = await request(`/admin/events/${fixture.event._id}`, { method: 'PATCH', as: fixture.owner, body: { status: 'REGISTRATION_OPEN' } });
  assert.equal(reopen.status, 409);
  assert.equal(reopen.body.code, 'EVENT_CANCELLED');
  assert.equal((await Event.findById(fixture.event._id).lean()).status, 'CANCELLED');
});
