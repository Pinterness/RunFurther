// Tra cứu vé công khai: GET /api/registrations/lookup (P22 task 1). Một SĐT hoặc email có thể đứng tên nhiều vé,
// nên API trả danh sách (tối đa 10). Ai cũng gọi được API này, nên phản hồi chỉ có họ tên đã che bớt, giải, cự ly,
// BIB, trạng thái và tình trạng nhận race-kit; không bao giờ có qrToken, SĐT hay email.
// Cùng file kiểm luôn GET /api/registrations/:id (P22 task 4): trang chứng nhận cần trạng thái giải để không in
// chứng nhận cho giải đã hủy.
// Chạy trên MongoDB trong bộ nhớ.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-ticket-lookup-test-secret';

const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const Registration = require('../src/backend/models/Registration');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_ticket_lookup' });
const { request, createUser } = harness;

let owner, seq = 0;
const lookup = query => request('/registrations/lookup?' + new URLSearchParams(query));

async function race(name) {
  seq += 1;
  const event = await Event.create({
    slug: `giai-tra-cuu-${seq}`, name, status: 'REGISTRATION_OPEN', location: { city: 'Đà Nẵng', venue: 'Biển Mỹ Khê' },
    dateInfo: { raceDate: new Date('2030-05-01T00:00:00Z'), registrationStart: new Date('2030-01-01T00:00:00Z'), registrationEnd: new Date('2030-04-01T00:00:00Z') },
  });
  const category = await EventCategory.create({ eventId: event._id, code: '10K', name: '10 km', distance: 10, price: 1, quotaTotal: 100 });
  return { event, category };
}

function ticket({ event, category }, { phone = '0901234567', email = 'nguoi.chay@test.local', fullName = 'Nguyễn Văn An', status = 'CONFIRMED' } = {}) {
  seq += 1;
  return Registration.create({
    userId: owner.id, eventId: event._id, categoryId: category._id, bibNumber: `B${seq}`, qrToken: `qr-tra-cuu-bi-mat-${seq}`, status,
    runnerProfile: { fullName, email, phone, birthday: '1995-03-10' },
    payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 1 },
  });
}

before(async () => {
  await harness.start();
  owner = await createUser();
});
after(harness.stop);

test('hai vé cùng số điện thoại ở hai giải thì trả về đủ cả hai', async () => {
  const songHan = await race('Giải Sông Hàn'), sonTra = await race('Giải Sơn Trà');
  await ticket(songHan, { phone: '0911000001' });
  await ticket(sonTra, { phone: '0911000001' });

  const { status, body } = await lookup({ query: '0911000001' });
  assert.equal(status, 200);
  assert.deepEqual(body.tickets.map(item => item.eventName).sort(), ['Giải Sông Hàn', 'Giải Sơn Trà']);
});

test('eventId sai định dạng thì 400 chứ không phải 500', async () => {
  const { status, body } = await lookup({ query: '0901234567', eventId: 'abc' });
  assert.equal(status, 400);
  assert.match(body.message, /giải/i);
});

test('eventId hợp lệ thì chỉ lấy vé của giải đó', async () => {
  const a = await race('Giải Lọc A'), b = await race('Giải Lọc B');
  await ticket(a, { email: 'loc.giai@test.local' });
  await ticket(b, { email: 'loc.giai@test.local' });

  const { status, body } = await lookup({ query: 'LOC.GIAI@test.local', eventId: String(b.event._id) });
  assert.equal(status, 200);
  assert.deepEqual(body.tickets.map(item => item.eventName), ['Giải Lọc B']);
});

test('phản hồi không có qrToken, SĐT, email; họ tên đã che bớt', async () => {
  const giai = await race('Giải Riêng Tư');
  const created = await ticket(giai, { phone: '0922000002', fullName: 'Trần Thị Bích Ngọc' });

  const { status, body } = await lookup({ query: '0922000002' });
  assert.equal(status, 200);
  assert.equal(body.tickets.length, 1);
  assert.deepEqual(Object.keys(body.tickets[0]).sort(), ['bibNumber', 'category', 'distance', 'eventName', 'fullName', 'raceKitIssued', 'status']);
  assert.equal(body.tickets[0].fullName, 'T. T. B. Ngọc');
  assert.equal(body.tickets[0].bibNumber, created.bibNumber);
  const json = JSON.stringify(body);
  for (const secret of [created.qrToken, '0922000002', 'nguoi.chay@test.local', 'Trần Thị Bích']) assert.ok(!json.includes(secret), secret);
});

test('một email đứng tên nhiều vé thì chỉ trả tối đa 10 vé', async () => {
  const giai = await race('Giải Đông Người');
  for (let i = 0; i < 12; i += 1) await ticket(giai, { email: 'doan.chay@test.local' });

  const { status, body } = await lookup({ query: 'doan.chay@test.local' });
  assert.equal(status, 200);
  assert.equal(body.tickets.length, 10);
});

test('không có vé nào khớp thì 404', async () => {
  const { status } = await lookup({ query: '0999999999' });
  assert.equal(status, 404);
});

test('vé đã hủy hoặc đã chuyển nhượng không hiện; vé đang chuyển nhượng vẫn hiện', async () => {
  const giai = await race('Giải Trạng Thái');
  for (const status of ['CONFIRMED', 'PENDING_TRANSFER', 'CANCELLED', 'TRANSFERRED']) await ticket(giai, { phone: '0933000003', status });

  const { status, body } = await lookup({ query: '0933000003' });
  assert.equal(status, 200);
  assert.deepEqual(body.tickets.map(item => item.status).sort(), ['CONFIRMED', 'PENDING_TRANSFER']);
});

test('vé của giải đang bị ẩn hoặc tạm ngừng không hiện; chỉ còn vé đó thì 404', async () => {
  const an = await race('Giải Bị Ẩn'), ngung = await race('Giải Tạm Ngừng'), mo = await race('Giải Đang Mở');
  await Event.updateOne({ _id: an.event._id }, { $set: { 'moderation.state': 'HIDDEN' } });
  await Event.updateOne({ _id: ngung.event._id }, { $set: { 'moderation.state': 'SUSPENDED' } });
  for (const giai of [an, ngung, mo]) await ticket(giai, { phone: '0944000004' });
  await ticket(an, { phone: '0955000005' });

  const visible = await lookup({ query: '0944000004' });
  assert.deepEqual(visible.body.tickets.map(item => item.eventName), ['Giải Đang Mở']);
  assert.equal((await lookup({ query: '0955000005' })).status, 404);
});

test('GET /registrations/:id trả trạng thái giải để trang chứng nhận biết giải đã hủy', async () => {
  const giai = await race('Giải Đã Hủy');
  await Event.updateOne({ _id: giai.event._id }, { $set: { status: 'CANCELLED' } });
  const created = await ticket(giai);

  const { status, body } = await request('/registrations/' + created._id, { as: owner });
  assert.equal(status, 200);
  assert.equal(body.registration.eventId.status, 'CANCELLED');
});

test('che tên: tên một chữ hay viết liền chỉ còn chữ cái đầu; chuỗi tách dấu (NFD) được gộp lại trước khi che', async () => {
  const giai = await race('Giải Che Tên');
  await ticket(giai, { phone: '0966000006', fullName: 'Madonna' });
  await ticket(giai, { phone: '0966000006', fullName: 'NguyễnThịLan' });
  await ticket(giai, { phone: '0966000006', fullName: 'Ôn Văn Ba'.normalize('NFD') });

  const { body } = await lookup({ query: '0966000006' });
  assert.deepEqual(body.tickets.map(item => item.fullName).sort(), ['M…', 'N…', 'Ô. V. Ba']);
});

test('không tra được bằng qrToken: mã QR chỉ để nhân sự quét ở cổng, trang tra cứu không mời nhập', async () => {
  const giai = await race('Giải Mã QR');
  const created = await ticket(giai, { phone: '0977000007' });
  assert.equal((await lookup({ query: created.qrToken })).status, 404);
  assert.equal((await lookup({ query: '0977000007' })).status, 200);
});

test('GET /registrations/:id: vé của người khác và vé không tồn tại cùng trả 404, không lộ vé có tồn tại hay không', async () => {
  const giai = await race('Giải Riêng');
  const created = await ticket(giai);
  const stranger = await createUser();

  const other = await request('/registrations/' + created._id, { as: stranger });
  const missing = await request('/registrations/' + new mongoose.Types.ObjectId(), { as: stranger });
  assert.equal(other.status, 404);
  assert.deepEqual(other.body, missing.body);
});
