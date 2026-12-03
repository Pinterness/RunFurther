// P25 · Trạng thái kết quả FINISHED / DNF (bỏ cuộc) / DNS (không xuất phát) và nhập kết quả hàng loạt.
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'isolated-result-status-secret';

const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Registration = require('../src/backend/models/Registration');
const Organization = require('../src/backend/models/Organization');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_result_status' });
const { createUser, request } = harness;

before(harness.start);
after(harness.stop);

let seq = 0;
const DAY = 86400000;

// Giải đã chạy xong (COMPLETED) với hai cự ly 21K và 5K; chủ giải có tài khoản EVENT_ADMIN.
async function finishedRace() {
  const owner = await createUser();
  const org = await Organization.create({ name: 'BTC thử', slug: 'btc-kq-' + (++seq), ownerId: owner.id });
  const event = await Event.create({
    slug: 'giai-kq-' + (++seq), name: 'Giải thử kết quả', createdBy: owner.id, organizerId: org._id, status: 'COMPLETED',
    dateInfo: { registrationStart: new Date(Date.now() - 40 * DAY), registrationEnd: new Date(Date.now() - 10 * DAY), raceDate: new Date(Date.now() - DAY) },
    location: { city: 'Huế', venue: 'Công viên' },
  });
  const half = await EventCategory.create({ eventId: event._id, code: '21K', name: 'Bán marathon', distance: 21, price: 500000, quotaTotal: 100 });
  const short = await EventCategory.create({ eventId: event._id, code: '5K', name: 'Chạy vui', distance: 5, price: 200000, quotaTotal: 100 });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
  return { owner, event, half, short };
}

// Một vé ghi thẳng vào DB; finishResult truyền nguyên dạng lưu trong DB, kể cả dữ liệu cũ không có status.
function runner(f, category, bib, fullName, finishResult, gender = 'Nam') {
  const n = ++seq;
  return Registration.create({
    userId: new mongoose.Types.ObjectId(), eventId: f.event._id, categoryId: category._id, bibNumber: bib, qrToken: 'qr-kq-' + n,
    status: 'CONFIRMED', runnerProfile: { fullName, email: `kq${n}@test.local`, phone: '0900000000', gender },
    payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 },
    ...(finishResult === undefined ? {} : { finishResult }),
  });
}

const results = async (f, query = '') => {
  const response = await request('/events/' + f.event.slug + '/results' + query);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
};
const table = body => body.results.map(row => [row.fullName, row.rank, row.resultStatus, row.chipTime ?? null]);

describe('Task 5 · Bảng kết quả có DNF và DNS', () => {
  it('DNF và DNS hiện cuối cự ly, không có hạng, không đẩy hạng người về đích', async () => {
    const f = await finishedRace();
    await runner(f, f.half, '21K-0001', 'Trần An', { status: 'FINISHED', chipTime: '1:30:00' });
    await runner(f, f.half, '21K-0002', 'Lê Bình', { status: 'DNF' });
    await runner(f, f.half, '21K-0003', 'Phạm Chi', { status: 'FINISHED', chipTime: '1:40:00' });
    await runner(f, f.half, '21K-0004', 'Võ Dũng', { status: 'DNS' });
    await runner(f, f.short, '5K-0001', 'Đỗ Em', { status: 'DNF' });
    await runner(f, f.short, '5K-0002', 'Ngô Phúc', { status: 'FINISHED', chipTime: '0:25:00' });
    const body = await results(f);
    assert.deepEqual(table(body), [
      ['Trần An', 1, 'FINISHED', '1:30:00'], ['Phạm Chi', 2, 'FINISHED', '1:40:00'], ['Lê Bình', null, 'DNF', null], ['Võ Dũng', null, 'DNS', null],
      ['Ngô Phúc', 1, 'FINISHED', '0:25:00'], ['Đỗ Em', null, 'DNF', null],
    ]);
    assert.equal(body.pagination.total, 6);
  });

  it('kết quả cũ không có status nhưng có chip time vẫn là người về đích; chip time rác vẫn bị loại như trước', async () => {
    const f = await finishedRace();
    await runner(f, f.half, '21K-0001', 'Trần An', { chipTime: '1:30:00' });
    await runner(f, f.half, '21K-0002', 'Lê Bình', { chipTime: 'DNF' });
    await runner(f, f.half, '21K-0003', 'Phạm Chi');
    assert.deepEqual(table(await results(f)), [['Trần An', 1, 'FINISHED', '1:30:00']]);
  });

  it('lọc giới tính và tìm tên vẫn giữ DNF, hạng người về đích tính trong nhóm đã lọc', async () => {
    const f = await finishedRace();
    await runner(f, f.half, '21K-0001', 'Trần An', { status: 'FINISHED', chipTime: '1:30:00' });
    await runner(f, f.half, '21K-0002', 'Lê Bình', { status: 'FINISHED', chipTime: '1:45:00' }, 'Nữ');
    await runner(f, f.half, '21K-0003', 'Phạm Chi', { status: 'DNF' }, 'Nữ');
    assert.deepEqual(table(await results(f, '?gender=' + encodeURIComponent('Nữ'))), [['Lê Bình', 1, 'FINISHED', '1:45:00'], ['Phạm Chi', null, 'DNF', null]]);
    assert.deepEqual(table(await results(f, '?search=' + encodeURIComponent('chi'))), [['Phạm Chi', null, 'DNF', null]]);
  });
});

describe('Task 5 · Nhập kết quả từng người có trạng thái', () => {
  const save = (f, registration, body) => request('/admin/events/' + f.event._id + '/registrations/' + registration._id + '/result', { method: 'PUT', as: f.owner, body });

  it('không gửi status thì là FINISHED như trước', async () => {
    const f = await finishedRace();
    const ticket = await runner(f, f.half, '21K-0001', 'Trần An');
    const saved = await save(f, ticket, { chipTime: '1:30:00', gunTime: '1:31:00' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual((await Registration.findById(ticket._id).lean()).finishResult, { status: 'FINISHED', chipTime: '1:30:00', gunTime: '1:31:00' });
  });

  it('DNF không cần chip time, và lưu xong thì xóa chip time cũ', async () => {
    const f = await finishedRace();
    const ticket = await runner(f, f.half, '21K-0001', 'Trần An', { status: 'FINISHED', chipTime: '1:30:00' });
    const saved = await save(f, ticket, { status: 'DNF' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual((await Registration.findById(ticket._id).lean()).finishResult, { status: 'DNF' });
  });

  it('từ chối DNS kèm chip time, status lạ, và FINISHED thiếu chip time', async () => {
    const f = await finishedRace();
    const ticket = await runner(f, f.half, '21K-0001', 'Trần An');
    for (const body of [{ status: 'DNS', chipTime: '1:30:00' }, { status: 'XONG', chipTime: '1:30:00' }, { status: 'FINISHED' }, { status: ['DNF'] }]) {
      const saved = await save(f, ticket, body);
      assert.equal(saved.status, 400, JSON.stringify(body) + ' → ' + JSON.stringify(saved.body));
      assert.equal(saved.body.code, 'RESULT_INVALID');
    }
    assert.equal((await Registration.findById(ticket._id).lean()).finishResult ?? null, null);
  });
});

describe('Task 5 · File xuất người chạy có trạng thái kết quả', () => {
  it('mỗi dòng có resultStatus: FINISHED, DNF, DNS hoặc null khi chưa nhập', async () => {
    const f = await finishedRace();
    await runner(f, f.half, '21K-0001', 'Trần An', { chipTime: '1:30:00' });
    await runner(f, f.half, '21K-0002', 'Lê Bình', { status: 'DNF' });
    await runner(f, f.half, '21K-0003', 'Phạm Chi');
    const exported = await request('/admin/events/' + f.event._id + '/runners/export', { as: f.owner });
    assert.deepEqual(exported.body.rows.map(row => row.resultStatus), ['FINISHED', 'DNF', null]);
  });
});
