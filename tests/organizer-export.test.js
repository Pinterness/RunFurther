// P25 · Ban tổ chức xuất danh sách người chạy và báo cáo doanh thu (dữ liệu JSON để trang ban tổ chức dựng CSV).
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-organizer-export-secret';

const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Registration = require('../src/backend/models/Registration');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const Booking = require('../src/backend/models/Booking');
const Refund = require('../src/backend/models/Refund');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_organizer_export' });
const { createUser, request } = harness;

before(harness.start);
after(harness.stop);

let seq = 0;
const DAY = 86400000;

// Một giải có hai cự ly 21K và 5K, chủ giải có tài khoản EVENT_ADMIN. Mặc định đã đóng đăng ký; open: true thì đang
// mở bán và còn 30 ngày tới ngày chạy, để mua và tự hủy vé được qua API thật.
async function makeEvent({ open = false } = {}) {
  const owner = await createUser();
  const org = await Organization.create({ name: 'BTC thử', slug: 'btc-xuat-' + (++seq), ownerId: owner.id });
  if (open) await OrganizerApplication.create({ userId: owner.id, organizationName: 'BTC thử', phone: '0900000000', description: 'Thử', status: 'APPROVED' });
  const event = await Event.create({
    slug: 'giai-xuat-' + (++seq), name: 'Giải thử xuất CSV', createdBy: owner.id, organizerId: org._id, status: open ? 'REGISTRATION_OPEN' : 'REGISTRATION_CLOSED',
    dateInfo: open
      ? { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + DAY), raceDate: new Date(Date.now() + 30 * DAY) }
      : { registrationStart: new Date(Date.now() - 20 * DAY), registrationEnd: new Date(Date.now() - DAY), raceDate: new Date(Date.now() + 5 * DAY) },
    location: { city: 'Huế', venue: 'Công viên' },
  });
  const half = await EventCategory.create({ eventId: event._id, code: '21K', name: 'Bán marathon', distance: 21, price: 500000, quotaTotal: 6000 });
  const short = await EventCategory.create({ eventId: event._id, code: '5K', name: 'Chạy vui', distance: 5, price: 200000, quotaTotal: 6000 });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
  return { owner, event, half, short };
}

// Dữ liệu một vé, ghi thẳng vào DB (không qua luồng đặt vé) để dựng nhanh nhiều người chạy.
function ticket(f, category, bib, extra = {}) {
  const n = ++seq;
  return {
    userId: new mongoose.Types.ObjectId(), eventId: f.event._id, categoryId: category._id, bibNumber: bib, qrToken: 'qr-xuat-' + n,
    status: 'CONFIRMED',
    runnerProfile: { fullName: 'Người chạy ' + n, email: `nguoichay${n}@test.local`, phone: '0901234567', gender: 'Nữ' },
    payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: category.price },
    logistics: { shirtSize: 'L' },
    ...extra,
  };
}

const exportOf = (f, as = f.owner) => request('/admin/events/' + f.event._id + '/runners/export', { as });

describe('Task 2 · GET /api/admin/events/:eventId/runners/export', () => {
  it('chủ giải nhận đủ các cột cần cho file CSV', async () => {
    const f = await makeEvent();
    await Registration.create(ticket(f, f.half, '21K-0001', {
      status: 'KIT_COLLECTED',
      runnerProfile: { fullName: 'Nguyễn Thị Ánh', email: 'anh@test.local', phone: '0912345678', gender: 'Nữ' },
      logistics: { shirtSize: 'S', hasCheckedIn: true, raceKitIssued: true },
      finishResult: { chipTime: '1:52:07', gunTime: '1:53:10' },
    }));
    const result = await exportOf(f);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.total, 1);
    assert.equal(result.body.truncated, false);
    assert.deepEqual(result.body.rows[0], {
      bibNumber: '21K-0001', fullName: 'Nguyễn Thị Ánh', category: 'Bán marathon', distance: 21, gender: 'Nữ', shirtSize: 'S',
      phone: '0912345678', status: 'KIT_COLLECTED', checkedIn: true, kitCollected: true, resultStatus: 'FINISHED', chipTime: '1:52:07', gunTime: '1:53:10',
    });
  });

  it('không chia trang: 60 người chạy trả về đủ 60 dòng, xếp theo BIB', async () => {
    const f = await makeEvent();
    const docs = [];
    for (let i = 60; i >= 1; i--) docs.push(ticket(f, i % 2 ? f.half : f.short, (i % 2 ? '21K-' : '5K-') + String(i).padStart(4, '0')));
    await Registration.insertMany(docs);
    const result = await exportOf(f);
    assert.equal(result.status, 200);
    assert.equal(result.body.rows.length, 60);
    const bibs = result.body.rows.map(row => row.bibNumber);
    assert.deepEqual(bibs, [...bibs].sort());
  });

  it('vé chưa có kết quả trả chipTime và gunTime là null, không lộ email hay dữ liệu thanh toán', async () => {
    const f = await makeEvent();
    await Registration.create(ticket(f, f.short, '5K-0001'));
    const [row] = (await exportOf(f)).body.rows;
    assert.equal(row.chipTime, null);
    assert.equal(row.gunTime, null);
    assert.equal(row.checkedIn, false);
    for (const key of ['email', 'payment', 'qrToken', 'userId', '_id']) assert.equal(key in row, false, key);
  });

  // Soát code-review: vé đã hủy hay đã chuyển nhượng không còn là người chạy của giải. Xuất ra thì lộ SĐT của người
  // không còn vé, làm sai số áo cần chuẩn bị và chiếm chỗ trong giới hạn 5.000 dòng.
  it('chỉ xuất vé còn hiệu lực: bỏ vé đã hủy và bản đã chuyển nhượng, giữ vé đang rao bán', async () => {
    const f = await makeEvent();
    await Registration.create([
      ticket(f, f.half, '21K-0001'), ticket(f, f.half, '21K-0002', { status: 'CANCELLED' }),
      ticket(f, f.half, '21K-0003', { status: 'TRANSFERRED' }), ticket(f, f.half, '21K-0004', { status: 'PENDING_TRANSFER' }),
      ticket(f, f.half, '21K-0005', { status: 'CHECKED_IN' }),
    ]);
    const result = await exportOf(f);
    assert.deepEqual(result.body.rows.map(row => row.bibNumber), ['21K-0001', '21K-0004', '21K-0005']);
    assert.equal(result.body.total, 3);
  });

  it('chỉ lấy người chạy của đúng giải này', async () => {
    const f = await makeEvent(), other = await makeEvent();
    await Registration.create([ticket(f, f.half, '21K-0001'), ticket(other, other.half, '21K-0002')]);
    const result = await exportOf(f);
    assert.deepEqual(result.body.rows.map(row => row.bibNumber), ['21K-0001']);
  });

  it('quá 5.000 người chạy thì trả 5.000 dòng đầu và báo truncated', async () => {
    const f = await makeEvent();
    const docs = [];
    for (let i = 1; i <= 5001; i++) docs.push(ticket(f, f.half, '21K-' + String(i).padStart(5, '0')));
    await Registration.insertMany(docs);
    const result = await exportOf(f);
    assert.equal(result.status, 200);
    assert.equal(result.body.rows.length, 5000);
    assert.equal(result.body.total, 5001);
    assert.equal(result.body.truncated, true);
  });

  it('chủ giải khác bị chặn 403, chưa đăng nhập bị 401, Super Admin cũng bị chặn 403', async () => {
    const f = await makeEvent(), stranger = await makeEvent(), admin = await createUser({ role: 'SUPER_ADMIN' });
    await Registration.create(ticket(f, f.half, '21K-0001'));
    assert.equal((await exportOf(f, stranger.owner)).status, 403);
    assert.equal((await request('/admin/events/' + f.event._id + '/runners/export')).status, 401);
    assert.equal((await exportOf(f, admin)).status, 403);
  });
});

// Một đơn ghi thẳng vào DB. Doanh thu đọc từ đơn (Booking), không đọc từ vé, vì vé bán lại trên marketplace
// không tạo đơn mới: tiền của chủ giải chỉ là tiền của đơn gốc.
function order(f, category, status, extra = {}) {
  const n = ++seq;
  return {
    orderCode: 'XUAT' + n, userId: new mongoose.Types.ObjectId(), eventId: f.event._id, categoryId: category._id,
    runnerInfo: { fullName: 'Người mua ' + n, email: `mua${n}@test.local`, phone: '0900000000' },
    price: category.price, totalAmount: category.price, pointsDiscount: 0, finalAmount: category.price,
    paymentMethod: 'WALLET', status, expiresAt: new Date(Date.now() + DAY), ...extra,
  };
}

const revenueOf = (f, as = f.owner) => request('/admin/events/' + f.event._id + '/revenue', { as });
const rowOf = (body, category) => body.categories.find(row => row.code === category.code);

describe('Task 3 · GET /api/admin/events/:eventId/revenue', () => {
  it('tính theo từng cự ly: vé đã trả, tổng tiền, tiền giảm bằng RunPoints, tiền thực thu, vé hủy và tiền đã hoàn', async () => {
    const f = await makeEvent(), other = await makeEvent();
    const ten = await EventCategory.create({ eventId: f.event._id, code: '10K', name: 'Mười cây', distance: 10, price: 300000, quotaTotal: 100 });
    const [, , , cancelled] = await Booking.create([
      order(f, f.half, 'PAID'),
      order(f, f.half, 'PAID', { pointsDiscount: 20000, finalAmount: 480000 }),
      order(f, f.half, 'PAID', { totalAmount: 650000, finalAmount: 650000 }),
      order(f, f.half, 'CANCELLED'),
      order(f, f.half, 'HOLD'), order(f, f.half, 'EXPIRED'), order(f, f.short, 'PAID'),
      order(other, other.half, 'PAID'),
    ]);
    await Refund.create({ bookingId: cancelled._id, eventId: f.event._id, recipientId: cancelled.userId, reason: 'SELF_CANCEL', paidAmount: 500000, amount: 500000 });

    const result = await revenueOf(f);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(rowOf(result.body, f.half), {
      categoryId: String(f.half._id), code: '21K', name: 'Bán marathon', distance: 21,
      paidCount: 3, grossAmount: 1650000, pointsDiscount: 20000, collectedAmount: 1630000, cancelledCount: 1, refundedAmount: 500000,
    });
    assert.deepEqual(rowOf(result.body, f.short), {
      categoryId: String(f.short._id), code: '5K', name: 'Chạy vui', distance: 5,
      paidCount: 1, grossAmount: 200000, pointsDiscount: 0, collectedAmount: 200000, cancelledCount: 0, refundedAmount: 0,
    });
    // Cự ly chưa bán được vé nào vẫn có dòng, toàn số 0.
    assert.equal(rowOf(result.body, ten).paidCount, 0);
    assert.deepEqual(result.body.totals, { paidCount: 4, grossAmount: 1850000, pointsDiscount: 20000, collectedAmount: 1830000, cancelledCount: 1, refundedAmount: 500000 });
  });

  it('cự ly dài đứng trước, giống bảng kết quả', async () => {
    const f = await makeEvent();
    await EventCategory.create({ eventId: f.event._id, code: '10K', name: 'Mười cây', distance: 10, price: 300000, quotaTotal: 100 });
    const result = await revenueOf(f);
    assert.deepEqual(result.body.categories.map(row => row.code), ['21K', '10K', '5K']);
  });

  it('vé mua bằng ví rồi tự hủy qua API thật (P24) hiện ở cột vé hủy và tiền đã hoàn, không còn trong tiền thực thu', async () => {
    // Mỗi người chỉ giữ được một vé mỗi giải, nên hai vé là của hai người.
    const f = await makeEvent({ open: true }), keeper = await createUser({ balance: 1000000 }), quitter = await createUser({ balance: 1000000 });
    const runnerInfo = { fullName: 'Người chạy', email: 'nguoichay@test.local', phone: '0900000000', birthday: '1995-04-12', nationality: 'Việt Nam' };
    const buy = async runner => {
      const held = await request('/bookings/hold', { method: 'POST', as: runner, body: { eventId: f.event._id, categoryId: f.short._id, runnerInfo, paymentMethod: 'WALLET' } });
      assert.equal(held.status, 201, JSON.stringify(held.body));
      const paid = await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'WALLET' } });
      assert.equal(paid.status, 200, JSON.stringify(paid.body));
      return held.body.booking._id;
    };
    await buy(keeper);
    const second = await buy(quitter);
    const cancelled = await request('/bookings/' + second + '/cancel', { method: 'POST', as: quitter });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));

    const row = rowOf((await revenueOf(f)).body, f.short);
    assert.equal(row.paidCount, 1);
    assert.equal(row.collectedAmount, 200000);
    assert.equal(row.cancelledCount, 1);
    assert.equal(row.refundedAmount, 200000);
  });

  // Thêm sau vòng chuyên gia soát (03-12).
  it('tiền đã hoàn là số thật sự vào ví (amount), không phải số đã trả (paidAmount) khi bị trừ phần điểm thưởng', async () => {
    const f = await makeEvent();
    const [cancelled] = await Booking.create([order(f, f.half, 'CANCELLED')]);
    await Refund.create({ bookingId: cancelled._id, eventId: f.event._id, recipientId: cancelled.userId, reason: 'SELF_CANCEL', paidAmount: 500000, amount: 450000 });
    assert.equal(rowOf((await revenueOf(f)).body, f.half).refundedAmount, 450000);
  });

  it('đơn của cự ly đã xóa và khoản hoàn không còn đơn gốc vẫn được tính vào tổng, mỗi loại một dòng riêng', async () => {
    const f = await makeEvent();
    const gone = { _id: new mongoose.Types.ObjectId(), code: 'XX', price: 300000 };
    await Booking.create([order(f, gone, 'PAID'), order(f, f.half, 'PAID')]);
    await Refund.create({ bookingId: new mongoose.Types.ObjectId(), eventId: f.event._id, recipientId: new mongoose.Types.ObjectId(), reason: 'SELF_CANCEL', paidAmount: 100000, amount: 100000 });
    const body = (await revenueOf(f)).body;
    const deleted = body.categories.find(row => row.categoryId === String(gone._id));
    assert.deepEqual([deleted.name, deleted.paidCount, deleted.collectedAmount], [null, 1, 300000]);
    const orphan = body.categories.find(row => row.categoryId === null);
    assert.deepEqual([orphan.cancelledCount, orphan.refundedAmount], [1, 100000]);
    assert.deepEqual([body.totals.paidCount, body.totals.collectedAmount, body.totals.refundedAmount], [2, 800000, 100000]);
  });

  it('chủ giải khác và Super Admin bị chặn 403', async () => {
    const f = await makeEvent(), stranger = await makeEvent(), admin = await createUser({ role: 'SUPER_ADMIN' });
    assert.equal((await revenueOf(f, stranger.owner)).status, 403);
    assert.equal((await revenueOf(f, admin)).status, 403);
  });
});
