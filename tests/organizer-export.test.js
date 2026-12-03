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
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_organizer_export' });
const { createUser, request } = harness;

before(harness.start);
after(harness.stop);

let seq = 0;
const DAY = 86400000;

// Một giải đã đóng đăng ký, có hai cự ly 21K và 5K, chủ giải có tài khoản EVENT_ADMIN.
async function makeEvent() {
  const owner = await createUser();
  const org = await Organization.create({ name: 'BTC thử', slug: 'btc-xuat-' + (++seq), ownerId: owner.id });
  const event = await Event.create({
    slug: 'giai-xuat-' + (++seq), name: 'Giải thử xuất CSV', createdBy: owner.id, organizerId: org._id, status: 'REGISTRATION_CLOSED',
    dateInfo: { registrationStart: new Date(Date.now() - 20 * DAY), registrationEnd: new Date(Date.now() - DAY), raceDate: new Date(Date.now() + 5 * DAY) },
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
      phone: '0912345678', status: 'KIT_COLLECTED', checkedIn: true, kitCollected: true, chipTime: '1:52:07', gunTime: '1:53:10',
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
