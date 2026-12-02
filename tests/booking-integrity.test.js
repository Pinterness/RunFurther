// P23 · Đặt vé an toàn và sửa lỗi dữ liệu: đơn trùng, BIB, ép kiểu query, xếp hạng, trạng thái giải, job nền.
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-booking-integrity-secret';

const { app } = require('../src/backend/server');
const ERROR_CODES = require('../src/backend/lib/errorCodes');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Booking = require('../src/backend/models/Booking');
const Registration = require('../src/backend/models/Registration');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_booking_integrity' });
const { createUser, request } = harness;

before(harness.start);
after(harness.stop);

let seq = 0;
const DAY = 86400000;

// Một giải đang mở bán, chủ giải đã được duyệt, có một cự ly 21K.
async function openEvent({ quota = 50, code = '21K' } = {}) {
  const owner = await createUser();
  const org = await Organization.create({ name: 'BTC thử', slug: 'btc-thu-' + (++seq), ownerId: owner.id });
  await OrganizerApplication.create({ userId: owner.id, organizationName: 'BTC thử', phone: '0900000000', description: 'Thử', status: 'APPROVED' });
  const event = await Event.create({
    slug: 'giai-thu-' + (++seq), name: 'Giải thử', createdBy: owner.id, organizerId: org._id, status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + DAY), raceDate: new Date(Date.now() + 2 * DAY) },
    location: { city: 'Huế', venue: 'Công viên' },
    bankAccountInfo: { bankBin: '970422', bankName: 'MBBank', accountNo: '123456789', accountName: 'BTC THU' },
  });
  const category = await EventCategory.create({ eventId: event._id, code, name: 'Bán marathon', distance: 21, price: 100000, quotaTotal: quota });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
  return { owner, event, category };
}

const runnerInfo = { fullName: 'Người chạy', email: 'nguoichay@test.local', phone: '0900000000', birthday: '1995-04-12', nationality: 'Việt Nam' };
const hold = (user, f, paymentMethod = 'WALLET') => request('/bookings/hold', {
  method: 'POST', as: user, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod },
});
const pay = (user, bookingId) => request('/bookings/' + bookingId + '/confirm', { method: 'POST', as: user, body: { paymentMethod: 'WALLET' } });

describe('Task 1 · Một tài khoản không giữ chỗ hai lần cùng giải', () => {
  it('đang có đơn giữ chỗ còn hạn thì lần giữ chỗ thứ hai trả 409 kèm id đơn cũ', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 1000000 });
    const first = await hold(runner, f);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await hold(runner, f);
    assert.equal(second.status, 409);
    assert.equal(second.body.code, ERROR_CODES.BOOKING_HOLD_EXISTS);
    assert.equal(second.body.details.bookingId, first.body.booking._id);
    assert.equal(await Booking.countDocuments({ userId: runner.id, eventId: f.event._id }), 1);
    assert.equal((await EventCategory.findById(f.category._id)).quotaHold, 1);
  });

  it('đã có vé của giải thì không giữ chỗ thêm được', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 1000000 });
    const first = await hold(runner, f);
    assert.equal((await pay(runner, first.body.booking._id)).status, 200);
    const again = await hold(runner, f);
    assert.equal(again.status, 409);
    assert.equal(again.body.code, ERROR_CODES.ALREADY_REGISTERED);
  });

  it('hai request giữ chỗ gửi cùng lúc chỉ tạo đúng một đơn', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 1000000 });
    const results = await Promise.all([1, 2, 3].map(() => hold(runner, f)));
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409, 409]);
    assert.equal(await Booking.countDocuments({ userId: runner.id, eventId: f.event._id }), 1);
    assert.equal((await EventCategory.findById(f.category._id)).quotaHold, 1);
  });

  it('vé đã bán lại qua marketplace thì người bán được mua vé mới; người khác không bị chặn', async () => {
    const f = await openEvent(), seller = await createUser({ balance: 1000000 }), other = await createUser({ balance: 1000000 });
    const first = await hold(seller, f);
    await pay(seller, first.body.booking._id);
    await Registration.updateOne({ userId: seller.id, eventId: f.event._id }, { $set: { status: 'TRANSFERRED' } });
    assert.equal((await hold(seller, f)).status, 201);
    assert.equal((await hold(other, f)).status, 201);
  });

  it('đơn cũ đã hết hạn thì giữ chỗ lại được', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 1000000 });
    const first = await hold(runner, f);
    await Booking.updateOne({ _id: first.body.booking._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await hold(runner, f)).status, 201);
  });
});
