// P30 · Giờ súng đi từ kết quả công khai tới thành tích, chứng nhận và hai nơi đọc được duyệt ở Q02.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
process.env.JWT_SECRET = 'isolated-race-ops-results-secret';
const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Registration = require('../src/backend/models/Registration');
const { parseFinishResult } = require('../src/backend/lib/finishResult');
const { createBackendHarness } = require('./helpers/backendHarness');
const harness = createBackendHarness({ app, dbName: 'runfurther_race_ops_results' });
const { createUser, request } = harness;
before(harness.start); after(harness.stop);
let seq = 0;
async function race() {
  const owner = await createUser({ dob: '1990-01-01' });
  const event = await Event.create({ slug: 'gio-sung-' + (++seq), name: 'Giải giờ súng', status: 'COMPLETED', createdBy: owner.id,
    dateInfo: { registrationStart: '2026-01-01', registrationEnd: '2026-01-02', raceDate: '2026-01-03' }, location: { city: 'Huế', venue: 'Công viên' } });
  const category = await EventCategory.create({ eventId: event._id, code: '21K', name: '21K', distance: 21, quotaTotal: 100 });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
  return { owner, event, category };
}
function ticket(f, finishResult, change = {}) {
  return Registration.create({ userId: f.owner.id, eventId: f.event._id, categoryId: f.category._id, bibNumber: '21K-' + (++seq), qrToken: 'qr-gun-' + seq,
    runnerProfile: { fullName: 'Người chạy ' + seq, email: f.owner.email, phone: '0900000000', birthday: '1990-01-01' },
    payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 }, finishResult, ...change });
}
describe('Task 6 · Kết quả chỉ có giờ súng vẫn đi đủ các đường đọc', () => {
  it('luật P25 nhận giờ súng riêng, giữ chặn chip 0 và DNF/DNS kèm giờ', () => {
    assert.deepEqual(parseFinishResult({ gunTime: ' 10:02:11 ' }).value, { status: 'FINISHED', gunTime: '10:02:11' });
    assert.ok(parseFinishResult({ chipTime: '0:00:00' }).error);
    for (const status of ['DNF', 'DNS']) assert.ok(parseFinishResult({ status, gunTime: '1:00:00' }).error);
    assert.deepEqual(parseFinishResult({ gunTime: '0:00:00' }).value, { status: 'FINISHED', gunTime: '0:00:00' });
  });
  it('xếp hạng bằng giây giờ súng kể cả hơn 10 giờ, fallback chip cũ, DNF/DNS không chiếm hạng', async () => {
    const f = await race();
    const slow = await ticket(f, { status: 'FINISHED', gunTime: '10:02:11', gunTimeSec: 36131 });
    const fast = await ticket(f, { status: 'FINISHED', gunTime: '9:58:00', gunTimeSec: 35880 });
    const chip = await ticket(f, { chipTime: '9:59:00' });
    const official = await ticket(f, { chipTime: '0:30:00', gunTime: '10:03:00' });
    const dnf = await ticket(f, { status: 'DNF' });
    await ticket(f, { gunTime: 'sai' });
    const response = await request('/events/' + f.event.slug + '/results');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.results.map(row => [row.bibNumber, row.rank]), [[fast.bibNumber, 1], [chip.bibNumber, 2], [slow.bibNumber, 3], [official.bibNumber, 4], [dnf.bibNumber, null]]);
    const searched = await request('/events/' + f.event.slug + '/results?search=' + slow.bibNumber);
    assert.equal(searched.body.results[0].rank, 3);
  });
  it('kết quả gun cũ thiếu status và số giây vẫn hiện; file xuất nhận FINISHED và không thêm dữ liệu riêng', async () => {
    const f = await race(), reg = await ticket(f, { gunTime: '1:12:34' });
    const response = await request('/events/' + f.event.slug + '/results');
    assert.equal(response.body.results[0]?.bibNumber, reg.bibNumber); assert.equal(response.body.results[0]?.rank, 1);
    const exported = await request('/admin/events/' + f.event._id + '/runners/export', { as: f.owner });
    assert.equal(exported.body.rows[0].resultStatus, 'FINISHED'); assert.equal(exported.body.rows[0].gunTime, '1:12:34');
    assert.equal(exported.body.rows[0].qrToken, undefined);
  });
  it('kết quả chip cũ kèm gun time sai dạng vẫn hiện giờ chip, không gắn nhãn giờ súng cho dữ liệu rác', async () => {
    const f = await race(), reg = await ticket(f, { chipTime: '1:10:00', gunTime: 'chưa xác định' });
    const response = await request('/events/' + f.event.slug + '/results');
    assert.equal(response.status, 200); assert.equal(response.body.results[0].bibNumber, reg.bibNumber);
    assert.equal(response.body.results[0].chipTime, '1:10:00'); assert.equal(response.body.results[0].gunTime, null);
  });
  it('thành tích và hồ sơ cộng đồng nhận giờ súng, bỏ DNF/DNS và vé mất hiệu lực', async () => {
    const f = await race();
    await ticket(f, { status: 'FINISHED', gunTime: '1:12:34' });
    await ticket(f, { status: 'DNF' }); await ticket(f, { status: 'DNS' });
    await ticket(f, { gunTime: '0:40:00' }, { status: 'CANCELLED' });
    const response = await request('/registrations/achievements/me', { as: f.owner });
    assert.equal(response.body.achievements.completedRaces, 1); assert.equal(response.body.achievements.totalKm, 21);
    assert.equal(response.body.achievements.personalBests['21K'], '1:12:34');
    const mine = await require('../src/backend/services/communityService').getMine(f.owner.id);
    assert.deepEqual(mine.results, { completedRaces: 1, totalKm: 21, bestTimes: { '21K': '1:12:34' } });
  });
  it('bot hỗ trợ hiện giờ súng riêng bằng đúng nhãn, không bịa chip time hoặc đưa DNF vào kết quả', async () => {
    const f = await race(); await ticket(f, { status: 'FINISHED', gunTime: '1:12:34' }); await ticket(f, { status: 'DNF' });
    const answer = await require('../src/backend/services/supportTasks').runTask('results', f.owner.id);
    assert.match(answer.reply, /gun time 1:12:34/); assert.doesNotMatch(answer.reply, /chip time/); assert.doesNotMatch(answer.reply, /undefined|null/);
  });
  it('chứng nhận và thẻ vé dùng giờ súng khi không có chip, giữ nhãn chip khi có chip thật', async () => {
    const { certificateState, certificateTime } = await import('../src/lib/certificate.js');
    const f = await race(), reg = (await ticket(f, { status: 'FINISHED', gunTime: '1:12:34' })).toObject();
    assert.equal(certificateState(reg), 'READY'); assert.deepEqual(certificateTime(reg), { label: 'Giờ súng', value: '1:12:34' });
    assert.deepEqual(certificateTime({ ...reg, finishResult: { chipTime: '1:11:00', gunTime: '1:12:34' } }), { label: 'Thời gian chip', value: '1:11:00' });
    assert.equal(certificateState({ ...reg, finishResult: { status: 'DNF', gunTime: '1:12:34' } }), 'DID_NOT_FINISH');
  });
});
