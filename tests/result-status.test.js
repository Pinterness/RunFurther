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

describe('Task 6 · POST /api/admin/events/:eventId/results/bulk', () => {
  const bulk = (f, body, as = f.owner) => request('/admin/events/' + f.event._id + '/results/bulk', { method: 'POST', as, body });
  // BIB trùng nhau giữa các giải trong cùng DB test, nên luôn tìm theo cả giải.
  const resultOf = async (f, bib) => (await Registration.findOne({ eventId: f.event._id, bibNumber: bib }).lean()).finishResult ?? null;
  // Ba người chạy 21K chưa có kết quả, BIB 21K-0001 đến 21K-0003.
  async function threeRunners() {
    const f = await finishedRace();
    for (const n of [1, 2, 3]) await runner(f, f.half, '21K-000' + n, 'Người chạy ' + n);
    return f;
  }
  const good = [
    { bib: '21K-0001', chipTime: '1:30:00', gunTime: '1:31:00' },
    { bib: '21K-0002', status: 'DNF' },
    { bib: '21K-0003', chipTime: '1:45:10', status: 'FINISHED' },
  ];

  it('3 dòng có 1 dòng sai BIB: dry-run báo đúng dòng 2 và không ghi gì; sửa xong thì ghi đủ 3 dòng', async () => {
    const f = await threeRunners();
    const rows = [good[0], { bib: '21K-9999', status: 'DNF' }, good[2]];
    const checked = await bulk(f, { rows, dryRun: true });
    assert.equal(checked.status, 200, JSON.stringify(checked.body));
    assert.equal(checked.body.valid, 2);
    assert.deepEqual(checked.body.errors.map(error => [error.row, error.bib]), [[2, '21K-9999']]);
    assert.match(checked.body.errors[0].message, /BIB/);
    for (const bib of ['21K-0001', '21K-0002', '21K-0003']) assert.equal(await resultOf(f, bib), null);

    const fixed = await bulk(f, { rows: good });
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    assert.equal(fixed.body.saved, 3);
    assert.deepEqual(await resultOf(f, '21K-0001'), { status: 'FINISHED', chipTime: '1:30:00', gunTime: '1:31:00' });
    assert.deepEqual(await resultOf(f, '21K-0002'), { status: 'DNF' });
    assert.deepEqual(await resultOf(f, '21K-0003'), { status: 'FINISHED', chipTime: '1:45:10' });
  });

  it('ghi thật mà còn một dòng lỗi thì không ghi dòng nào, trả 400 kèm lỗi theo dòng', async () => {
    const f = await threeRunners();
    const saved = await bulk(f, { rows: [good[0], good[1], { bib: '21K-0003', chipTime: '1:75:00' }] });
    assert.equal(saved.status, 400);
    assert.equal(saved.body.code, 'RESULT_INVALID');
    assert.deepEqual(saved.body.details.errors.map(error => error.row), [3]);
    for (const bib of ['21K-0001', '21K-0002', '21K-0003']) assert.equal(await resultOf(f, bib), null);
  });

  it('báo từng loại lỗi đúng dòng: giờ sai dạng, status lạ, DNS kèm giờ, BIB trống, BIB trùng, vé đã hủy', async () => {
    const f = await threeRunners();
    await runner(f, f.half, '21K-0004', 'Đã hủy').then(ticket => Registration.updateOne({ _id: ticket._id }, { status: 'CANCELLED' }));
    const rows = [
      { bib: '21K-0001', chipTime: '90 phút' }, { bib: '21K-0002', status: 'XONG' }, { bib: '21K-0003', status: 'DNS', chipTime: '1:00:00' },
      { bib: '  ', chipTime: '1:00:00' }, { bib: '21k-0001', status: 'DNF' }, { bib: '21K-0004', status: 'DNF' },
    ];
    const checked = await bulk(f, { rows, dryRun: true });
    assert.equal(checked.status, 200, JSON.stringify(checked.body));
    assert.deepEqual(checked.body.errors.map(error => error.row), [1, 2, 3, 4, 5, 6]);
    assert.match(checked.body.errors[4].message, /trùng.*dòng 1/);
    assert.equal(checked.body.valid, 0);
  });

  it('BIB viết thường và có khoảng trắng vẫn khớp; dry-run đếm số người đã có kết quả sẽ bị ghi đè', async () => {
    const f = await threeRunners();
    await Registration.updateOne({ eventId: f.event._id, bibNumber: '21K-0001' }, { finishResult: { status: 'FINISHED', chipTime: '2:00:00' } });
    const checked = await bulk(f, { rows: [{ bib: ' 21k-0001 ', chipTime: '1:59:00' }, { bib: '21K-0002', status: 'dns' }], dryRun: true });
    assert.deepEqual(checked.body.errors, []);
    assert.equal(checked.body.valid, 2);
    assert.equal(checked.body.replacing, 1);
    const saved = await bulk(f, { rows: [{ bib: ' 21k-0001 ', chipTime: '1:59:00' }, { bib: '21K-0002', status: 'dns' }] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(await resultOf(f, '21K-0001'), { status: 'FINISHED', chipTime: '1:59:00' });
    assert.deepEqual(await resultOf(f, '21K-0002'), { status: 'DNS' });
  });

  it('không nhận BIB của giải khác', async () => {
    const f = await threeRunners(), other = await finishedRace();
    await runner(other, other.half, '21K-0777', 'Người giải khác');
    const checked = await bulk(f, { rows: [{ bib: '21K-0777', status: 'DNF' }], dryRun: true });
    assert.deepEqual(checked.body.errors.map(error => error.row), [1]);
  });

  it('nhận đủ 2.000 dòng (body lớn hơn giới hạn 100 KB mặc định), từ chối 2.001 dòng và danh sách rỗng', async () => {
    const f = await finishedRace();
    const docs = [];
    for (let i = 1; i <= 2000; i++) {
      docs.push({ userId: new mongoose.Types.ObjectId(), eventId: f.event._id, categoryId: f.half._id, bibNumber: '21K-' + String(i).padStart(5, '0'), qrToken: 'qr-bulk-' + seq + '-' + i,
        status: 'CONFIRMED', runnerProfile: { fullName: 'Người ' + i, email: i + '@test.local', phone: '0900000000' }, payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 } });
    }
    await Registration.insertMany(docs);
    const rows = docs.map(doc => ({ bib: doc.bibNumber, chipTime: '2:00:00', gunTime: '2:01:30', status: 'FINISHED' }));
    assert.ok(JSON.stringify({ rows }).length > 100 * 1024);
    const saved = await bulk(f, { rows });
    assert.equal(saved.status, 200, JSON.stringify(saved.body).slice(0, 300));
    assert.equal(saved.body.saved, 2000);
    assert.equal(await Registration.countDocuments({ eventId: f.event._id, 'finishResult.status': 'FINISHED' }), 2000);

    const tooMany = await bulk(f, { rows: [...rows, rows[0]], dryRun: true });
    assert.equal(tooMany.status, 400);
    assert.equal(tooMany.body.code, 'RESULT_INVALID');
    for (const body of [{ rows: [] }, { rows: 'abc' }, {}]) assert.equal((await bulk(f, body)).status, 400, JSON.stringify(body));
  });

  it('giải đang bị ẩn vì kiểm duyệt thì cả bước kiểm cũng bị chặn, không báo "không có lỗi"', async () => {
    const f = await threeRunners();
    await Event.updateOne({ _id: f.event._id }, { 'moderation.state': 'HIDDEN', 'moderation.reason': 'Thử' });
    assert.equal((await bulk(f, { rows: good, dryRun: true })).status, 409);
  });

  it('giải đã hủy thì không nhập được; chủ giải khác và Super Admin bị chặn', async () => {
    const f = await threeRunners(), stranger = await finishedRace(), admin = await createUser({ role: 'SUPER_ADMIN' });
    assert.equal((await bulk(f, { rows: good, dryRun: true }, stranger.owner)).status, 403);
    assert.equal((await bulk(f, { rows: good, dryRun: true }, admin)).status, 403);
    await Event.updateOne({ _id: f.event._id }, { status: 'CANCELLED' });
    const saved = await bulk(f, { rows: good });
    assert.equal(saved.status, 409);
    assert.equal(saved.body.code, 'EVENT_CANCELLED');
    assert.equal(await resultOf(f, '21K-0001'), null);
  });

  // Các test dưới đây thêm sau vòng chuyên gia soát (03-12).
  it('giải đã hủy thì cả bước kiểm cũng trả 409, không báo "không có lỗi"', async () => {
    const f = await threeRunners();
    await Event.updateOne({ _id: f.event._id }, { status: 'CANCELLED' });
    const checked = await bulk(f, { rows: good, dryRun: true });
    assert.equal(checked.status, 409);
    assert.equal(checked.body.code, 'EVENT_CANCELLED');
  });

  it('dryRun không phải true/false (ví dụ chuỗi "true") thì trả 400, không ghi thật', async () => {
    const f = await threeRunners();
    for (const dryRun of ['true', 1, 'false', null]) {
      const response = await bulk(f, { rows: good, dryRun });
      assert.equal(response.status, 400, JSON.stringify(dryRun) + ' → ' + JSON.stringify(response.body));
      assert.equal(response.body.code, 'RESULT_INVALID');
    }
    for (const bib of ['21K-0001', '21K-0002', '21K-0003']) assert.equal(await resultOf(f, bib), null);
  });

  it('BIB dài bất thường bị báo lỗi và chỉ nhắc lại phần đầu, để phản hồi không phình to', async () => {
    const f = await threeRunners();
    const checked = await bulk(f, { rows: [{ bib: 'X'.repeat(2400), status: 'DNF' }], dryRun: true });
    assert.equal(checked.status, 200, JSON.stringify(checked.body).slice(0, 300));
    const [error] = checked.body.errors;
    assert.equal(error.row, 1);
    assert.ok(error.bib.length <= 41, 'bib nhắc lại tối đa 40 ký tự và dấu …');
    assert.ok(error.message.length < 200, error.message.slice(0, 300));
  });

  it('lỗi BIB trùng trả thêm duplicateOf (số thứ tự dòng gửi lên) để trang đổi sang số dòng trong ô dán', async () => {
    const f = await threeRunners();
    const checked = await bulk(f, { rows: [good[0], good[1], { bib: '21k-0001', status: 'DNS' }], dryRun: true });
    assert.deepEqual(checked.body.errors.map(error => [error.row, error.duplicateOf]), [[3, 1]]);
  });

  it('vé đang rao bán chuyển nhượng có câu báo riêng thay vì "không có vé"', async () => {
    const f = await threeRunners();
    await Registration.updateOne({ eventId: f.event._id, bibNumber: '21K-0002' }, { status: 'PENDING_TRANSFER' });
    const checked = await bulk(f, { rows: [{ bib: '21K-0002', status: 'DNS' }], dryRun: true });
    assert.equal(checked.body.errors.length, 1);
    assert.match(checked.body.errors[0].message, /rao bán/);
  });

  it('từ chối chip time 0:00:00 (ô giờ trống trong Excel dán ra thành 0:00:00), DNF kèm gun time và gun time sai dạng', async () => {
    const f = await threeRunners();
    const rows = [{ bib: '21K-0001', chipTime: '0:00:00' }, { bib: '21K-0002', status: 'DNF', gunTime: '1:00:00' }, { bib: '21K-0003', chipTime: '1:00:00', gunTime: '61 phút' }];
    const checked = await bulk(f, { rows, dryRun: true });
    assert.deepEqual(checked.body.errors.map(error => error.row), [1, 2, 3]);
    assert.match(checked.body.errors[0].message, /0:00:00/);
  });
});

describe('Task 6 · Giới hạn body chỉ nới cho đường nhập hàng loạt', () => {
  it('API khác của ban tổ chức vẫn từ chối body trên 100 KB', async () => {
    const f = await finishedRace();
    const big = await request('/admin/events/' + f.event._id + '/categories', { method: 'POST', as: f.owner, body: { name: 'x'.repeat(150 * 1024) } });
    assert.equal(big.status, 413);
  });
});
