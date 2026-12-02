// P23 · Đặt vé an toàn và sửa lỗi dữ liệu: đơn trùng, BIB, ép kiểu query, xếp hạng, trạng thái giải, job nền.
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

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

describe('Task 2 · BIB ngắn, cấp theo thứ tự trong từng cự ly', () => {
  // Mỗi người chạy một tài khoản riêng, vì một tài khoản chỉ có một vé mỗi giải (task 1).
  async function ticket(f, category = f.category) {
    const runner = await createUser({ balance: 1000000 });
    const held = await request('/bookings/hold', { method: 'POST', as: runner, body: { eventId: f.event._id, categoryId: category._id, runnerInfo, paymentMethod: 'WALLET' } });
    assert.equal(held.status, 201, JSON.stringify(held.body));
    return { runner, bookingId: held.body.booking._id };
  }

  it('vé đầu tiên của cự ly 21K có BIB 21K-0001, rồi 21K-0002', async () => {
    const f = await openEvent();
    const first = await ticket(f), second = await ticket(f);
    assert.equal((await pay(first.runner, first.bookingId)).body.bibNumber, '21K-0001');
    assert.equal((await pay(second.runner, second.bookingId)).body.bibNumber, '21K-0002');
  });

  it('mỗi cự ly đếm riêng', async () => {
    const f = await openEvent();
    const fiveK = await EventCategory.create({ eventId: f.event._id, code: '5K', name: 'Chạy vui', distance: 5, price: 100000, quotaTotal: 10 });
    const half = await ticket(f), fun = await ticket(f, fiveK);
    assert.equal((await pay(half.runner, half.bookingId)).body.bibNumber, '21K-0001');
    assert.equal((await pay(fun.runner, fun.bookingId)).body.bibNumber, '5K-0001');
  });

  it('20 lượt thanh toán cùng lúc cho ra 20 BIB khác nhau và liên tiếp', async () => {
    const f = await openEvent();
    const holds = [];
    for (let i = 0; i < 20; i++) holds.push(await ticket(f));
    const paid = await Promise.all(holds.map(item => pay(item.runner, item.bookingId)));
    assert.ok(paid.every(item => item.status === 200), JSON.stringify(paid.map(item => item.status)));
    const bibs = paid.map(item => item.body.bibNumber).sort();
    assert.deepEqual(bibs, Array.from({ length: 20 }, (_, i) => '21K-' + String(i + 1).padStart(4, '0')));
  });

  it('BIB đã bị ban tổ chức dùng tay thì bỏ qua số đó', async () => {
    const f = await openEvent();
    const first = await ticket(f), second = await ticket(f);
    const issued = await pay(first.runner, first.bookingId);
    await Registration.updateOne({ bibNumber: issued.body.bibNumber, eventId: f.event._id }, { $set: { bibNumber: '21K-0002' } });
    assert.equal((await pay(second.runner, second.bookingId)).body.bibNumber, '21K-0003');
  });
});

describe('Task 3 · Tham số query phải là đúng một chuỗi hợp lệ', () => {
  // Express 4 đọc ?categoryId[$ne]=x thành { $ne: 'x' } và ?a=1&a=2 thành mảng. Đưa thẳng vào bộ lọc Mongo thì
  // người ngoài tự chèn toán tử, ví dụ xem kết quả của mọi cự ly khi trang chỉ cho chọn một.
  const invalid = async (path, as) => {
    const response = await request(path, as ? { as } : {});
    assert.equal(response.status, 400, path + ' → ' + JSON.stringify(response.body));
    assert.equal(response.body.code, ERROR_CODES.INVALID_QUERY);
  };

  it('kết quả giải: categoryId và gender không nhận toán tử, mảng hay giá trị lạ', async () => {
    const f = await openEvent();
    const base = '/events/' + f.event.slug + '/results';
    await invalid(base + '?categoryId[$ne]=' + f.category._id);
    await invalid(base + '?categoryId=' + f.category._id + '&categoryId=' + f.category._id);
    await invalid(base + '?categoryId=abc');
    await invalid(base + '?gender[$ne]=Nam');
    await invalid(base + '?gender=Robot');
    assert.equal((await request(base + '?categoryId=' + f.category._id + '&gender=' + encodeURIComponent('Nữ'))).status, 200);
    assert.equal((await request(base + '?categoryId=&gender=')).status, 200);
  });

  it('marketplace: eventId và listingType không nhận toán tử hay mảng', async () => {
    const f = await openEvent();
    await invalid('/marketplace?eventId[$ne]=' + f.event._id);
    await invalid('/marketplace?eventId=' + f.event._id + '&eventId=' + f.event._id);
    await invalid('/marketplace?listingType[$ne]=GEAR');
    await invalid('/marketplace?listingType=VE_SO');
    assert.equal((await request('/marketplace?listingType=GEAR&eventId=' + f.event._id)).status, 200);
  });

  it('danh sách đơn xin làm ban tổ chức: status chỉ nhận ba giá trị', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    await invalid('/admin/platform/applications?status[$ne]=APPROVED', admin);
    await invalid('/admin/platform/applications?status=ALL', admin);
    assert.equal((await request('/admin/platform/applications?status=PENDING', { as: admin })).status, 200);
  });
});

describe('Task 4 · Bảng kết quả xếp hạng trong từng cự ly', () => {
  // Người về đích: tạo thẳng bản ghi vé có kết quả, như sau khi ban tổ chức nhập thành tích.
  async function finisher(f, category, fullName, chipTime, gender = 'Nam') {
    const runner = await createUser();
    seq += 1;
    return Registration.create({
      userId: runner.id, eventId: f.event._id, categoryId: category._id, bibNumber: category.code + '-T' + seq,
      qrToken: 'RF-ket-qua-' + seq, status: 'CONFIRMED',
      runnerProfile: { fullName, email: 'ketqua' + seq + '@test.local', phone: '0900000000', gender },
      payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 },
      ...(chipTime ? { finishResult: { chipTime, gunTime: chipTime } } : {}),
    });
  }
  async function race() {
    const f = await openEvent();
    const fiveK = await EventCategory.create({ eventId: f.event._id, code: '5K', name: 'Chạy vui', distance: 5, price: 100000, quotaTotal: 10 });
    await finisher(f, f.category, 'Trần An', '1:30:00');
    await finisher(f, f.category, 'Lê Bình', '1:45:00', 'Nữ');
    await finisher(f, f.category, 'Phạm Chi', '1:40:00', 'Nữ');
    await finisher(f, fiveK, 'Võ Dũng', '0:25:00');
    await finisher(f, fiveK, 'Đỗ Em', '0:20:00', 'Nữ');
    await finisher(f, fiveK, 'Ngô Phúc', 'DNF');
    await finisher(f, fiveK, 'Hồ Giang', null);
    return { ...f, fiveK };
  }
  const results = async (f, query = '') => {
    const response = await request('/events/' + f.event.slug + '/results' + query);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const ranks = body => Object.fromEntries(body.results.map(row => [row.fullName, row.rank]));

  it('xem tất cả cự ly: người nhanh nhất của mỗi cự ly đều hạng 1', async () => {
    const f = await race();
    const body = await results(f);
    assert.deepEqual(ranks(body), { 'Trần An': 1, 'Phạm Chi': 2, 'Lê Bình': 3, 'Đỗ Em': 1, 'Võ Dũng': 2 });
    assert.equal(body.pagination.total, 5);
    assert.ok(body.results.every(row => row.category?.code), 'mỗi dòng có cự ly để hiện cột Cự ly');
    // Cự ly dài đứng trước, trong cự ly theo hạng.
    assert.deepEqual(body.results.map(row => row.fullName), ['Trần An', 'Phạm Chi', 'Lê Bình', 'Đỗ Em', 'Võ Dũng']);
  });

  it('lọc cự ly và giới tính thì hạng tính lại trong nhóm đó', async () => {
    const f = await race();
    assert.deepEqual(ranks(await results(f, '?categoryId=' + f.fiveK._id)), { 'Đỗ Em': 1, 'Võ Dũng': 2 });
    assert.deepEqual(ranks(await results(f, '?categoryId=' + f.category._id + '&gender=' + encodeURIComponent('Nữ'))), { 'Phạm Chi': 1, 'Lê Bình': 2 });
  });

  it('tìm theo tên hay BIB vẫn giữ hạng thật, và phân trang đếm đúng tổng', async () => {
    const f = await race();
    const found = await results(f, '?search=' + encodeURIComponent('bình'));
    assert.deepEqual(ranks(found), { 'Lê Bình': 3 });
    assert.equal(found.pagination.total, 1);
    const page = await results(f, '?limit=2&page=2');
    assert.deepEqual(page.results.map(row => row.fullName), ['Lê Bình', 'Đỗ Em']);
    assert.equal(page.pagination.total, 5);
    assert.equal(page.pagination.totalPages, 3);
  });
});

describe('Task 5 · Trạng thái giải chỉ đi theo các bước hợp lệ', () => {
  const patchStatus = (f, status, extra = {}) => request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status, ...extra } });

  it('đi đủ vòng đời DRAFT → PUBLISHED → mở → đóng → mở lại → kết thúc', async () => {
    const f = await openEvent();
    await Event.updateOne({ _id: f.event._id }, { status: 'DRAFT' });
    for (const status of ['PUBLISHED', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'REGISTRATION_OPEN', 'COMPLETED']) {
      const response = await patchStatus(f, status);
      assert.equal(response.status, 200, status + ' → ' + JSON.stringify(response.body));
    }
  });

  it('giải đã kết thúc không mở bán lại được, giải đang bán không quay về nháp', async () => {
    const f = await openEvent();
    for (const status of ['PUBLISHED', 'DRAFT']) {
      const response = await patchStatus(f, status);
      assert.equal(response.status, 409, status);
      assert.equal(response.body.code, ERROR_CODES.EVENT_STATUS_INVALID);
      assert.deepEqual(response.body.details.allowed, ['REGISTRATION_CLOSED', 'COMPLETED', 'CANCELLED']);
    }
    assert.equal((await patchStatus(f, 'COMPLETED')).status, 200);
    for (const status of ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'CANCELLED']) {
      assert.equal((await patchStatus(f, status)).status, 409, status);
    }
    assert.equal((await Event.findById(f.event._id)).status, 'COMPLETED');
  });

  it('gửi lại đúng trạng thái hiện tại kèm thông tin khác vẫn lưu được; trạng thái lạ trả 400', async () => {
    const f = await openEvent();
    assert.equal((await patchStatus(f, 'REGISTRATION_OPEN', { name: 'Giải đổi tên' })).status, 200);
    assert.equal((await Event.findById(f.event._id)).name, 'Giải đổi tên');
    assert.equal((await patchStatus(f, 'ARCHIVED')).status, 400);
    assert.equal((await patchStatus(f, { $ne: 'DRAFT' })).status, 400);
  });

  it('chỉ nhận tiền khi giải đang mở hoặc vừa đóng đăng ký', async () => {
    const f = await openEvent(), early = await createUser({ balance: 1000000 }), legacy = await createUser({ balance: 1000000 });
    const kept = await hold(early, f), stale = await hold(legacy, f);
    // Đóng đăng ký sau khi người chạy đã giữ chỗ: suất đã giữ vẫn được trả tiền.
    assert.equal((await patchStatus(f, 'REGISTRATION_CLOSED')).status, 200);
    assert.equal((await pay(early, kept.body.booking._id)).status, 200);
    // Dữ liệu cũ có giải bị đưa về nháp khi còn đơn giữ chỗ: không trả tiền được nữa.
    await Event.updateOne({ _id: f.event._id }, { status: 'DRAFT' });
    const blocked = await pay(legacy, stale.body.booking._id);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'EVENT_NOT_PAYABLE');
  });
});

describe('Task 6 · Một đơn dữ liệu lệch không làm kẹt việc nhả chỗ và đối soát', () => {
  const bookingService = require('../src/backend/services/bookingService');
  const sepayService = require('../src/backend/services/sepayService');

  // Đơn giữ chỗ đã quá hạn nhưng quotaHold của cự ly đã về 0 (dữ liệu bị sửa tay): nhả chỗ đơn này sẽ lỗi.
  async function brokenExpiredHold() {
    const f = await openEvent(), runner = await createUser({ balance: 1000000 });
    const held = await hold(runner, f);
    await Booking.updateOne({ _id: held.body.booking._id }, { $set: { expiresAt: new Date(Date.now() - 60000) } });
    await EventCategory.updateOne({ _id: f.category._id }, { $set: { quotaHold: 0 } });
    return { ...f, bookingId: held.body.booking._id };
  }

  it('quét đơn quá hạn bỏ qua đơn lỗi và vẫn nhả chỗ các đơn khác', async () => {
    const broken = await brokenExpiredHold();
    const f = await openEvent(), runner = await createUser({ balance: 1000000 });
    const held = await hold(runner, f);
    await Booking.updateOne({ _id: held.body.booking._id }, { $set: { expiresAt: new Date(Date.now() - 60000) } });
    const report = await bookingService.expireBookings();
    assert.ok(report.failed >= 1);
    assert.equal((await Booking.findById(held.body.booking._id)).status, 'EXPIRED');
    assert.equal((await EventCategory.findById(f.category._id)).quotaHold, 0);
    assert.equal((await Booking.findById(broken.bookingId)).status, 'HOLD');
  });

  it('người khác vẫn giữ chỗ được ở giải có đơn lỗi', async () => {
    const broken = await brokenExpiredHold();
    assert.equal((await hold(await createUser({ balance: 1000000 }), broken)).status, 201);
  });

  it('chủ giải khác vẫn duyệt chuyển khoản được khi giải kia có đơn lỗi', async () => {
    await brokenExpiredHold();
    const f = await openEvent(), runner = await createUser();
    const held = await hold(runner, f, 'VIETQR');
    const pending = await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'VIETQR' } });
    assert.equal(pending.status, 202, JSON.stringify(pending.body));
    const review = await request('/admin/events/' + f.event._id + '/payments/' + pending.body.paymentRequest._id + '/review', {
      method: 'POST', as: f.owner, body: { status: 'APPROVED', bankReference: 'CK-DUYET-' + Date.now() },
    });
    assert.equal(review.status, 200, JSON.stringify(review.body));
  });

  it('job nền: nhả chỗ lỗi thì vẫn xử lý lại các giao dịch SePay đang chờ', async (t) => {
    let resumed = 0;
    t.mock.method(bookingService, 'expireBookings', async () => { throw new Error('mất kết nối giữa chừng'); });
    t.mock.method(sepayService, 'resumePendingReceipts', async () => { resumed += 1; });
    t.mock.method(console, 'error', () => {});
    const { runPaymentMaintenance } = require('../src/backend/services/paymentMaintenance');
    const report = await runPaymentMaintenance();
    assert.equal(resumed, 1);
    assert.equal(report.expiry, 'failed');
    assert.equal(report.receipts, 'ok');
  });

  it('giải bị tạm ngừng thì lỗi thanh toán có mã EVENT_UNAVAILABLE để người đối soát biết lý do', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 1000000 });
    const held = await hold(runner, f);
    await Event.updateOne({ _id: f.event._id }, { $set: { 'moderation.state': 'SUSPENDED' } });
    const paid = await pay(runner, held.body.booking._id);
    assert.equal(paid.status, 409);
    assert.equal(paid.body.code, 'EVENT_UNAVAILABLE');
  });
});

describe('Task 8 · Người bán vé lại không xem được vé của người mua', () => {
  it('gọi lại xác nhận đơn gốc sau khi bán vé không trả mã QR, email, số điện thoại của người mua', async () => {
    const f = await openEvent(), seller = await createUser({ balance: 1000000 }), buyer = await createUser({ balance: 1000000 });
    const held = await hold(seller, f);
    const paid = await pay(seller, held.body.booking._id);
    assert.equal(paid.status, 200);
    const listing = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId: paid.body.registration._id, title: 'Nhượng vé 21K', price: 100000 } });
    assert.equal(listing.status, 201, JSON.stringify(listing.body));
    const bought = await request('/marketplace/' + listing.body.listing._id + '/buy', { method: 'POST', as: buyer, body: { newRunnerProfile: { fullName: 'Người mua vé', email: 'nguoimua@test.local', phone: '0911222333', birthday: '1994-03-08', nationality: 'Việt Nam' } } });
    assert.equal(bought.status, 200, JSON.stringify(bought.body));
    const ticket = await Registration.findById(paid.body.registration._id).lean();
    assert.equal(String(ticket.userId), buyer.id);

    const again = await pay(seller, held.body.booking._id);
    const text = JSON.stringify(again.body);
    assert.equal(again.body.registration ?? null, null);
    for (const secret of [ticket.qrToken, 'nguoimua@test.local', '0911222333']) assert.ok(!text.includes(secret), 'lộ ' + secret);
  });
});

describe('Task 9 · Trang thanh toán biết đúng lý do không trả tiền được', () => {
  const reasonFor = async (setup) => {
    const f = await openEvent(), runner = await createUser({ balance: 1000000 });
    const held = await hold(runner, f);
    await setup(f);
    const read = await request('/bookings/' + held.body.booking._id, { as: runner });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    return [read.body.paymentBlocked, read.body.paymentBlockedReason];
  };

  it('mỗi tình huống chặn thanh toán có mã lý do riêng', async () => {
    assert.deepEqual(await reasonFor(async () => {}), [false, null]);
    assert.deepEqual(await reasonFor(f => Event.updateOne({ _id: f.event._id }, { status: 'CANCELLED' })), [true, 'EVENT_CANCELLED']);
    assert.deepEqual(await reasonFor(f => Event.updateOne({ _id: f.event._id }, { status: 'COMPLETED' })), [true, 'EVENT_COMPLETED']);
    assert.deepEqual(await reasonFor(f => Event.updateOne({ _id: f.event._id }, { status: 'DRAFT' })), [true, 'EVENT_NOT_OPEN']);
    // Bị ẩn hay tạm ngừng thì báo theo kiểm duyệt, kể cả khi trạng thái giải cũng không nhận tiền.
    assert.deepEqual(await reasonFor(f => Event.updateOne({ _id: f.event._id }, { status: 'CANCELLED', 'moderation.state': 'SUSPENDED' })), [true, 'EVENT_UNAVAILABLE']);
  });
});
