const { it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
process.env.JWT_SECRET = 'thu-tram-kiem-soat';
const { app } = require('../src/backend/server');
const { createBackendHarness } = require('./helpers/backendHarness');
const harness = createBackendHarness({ app, dbName: 'runfurther_checkpoint' });
const { request, createUser } = harness;
const { race, actor, ticket, report } = require('./helpers/raceStationFixtures').fixtures(harness);
const Station = require('../src/backend/models/Station');
const StartGun = require('../src/backend/models/StartGun');
const Registration = require('../src/backend/models/Registration');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Event = require('../src/backend/models/Event');
const { parseFinishResult, resultStatusOf, resultTime, finishedResultFilter } = require('../src/backend/lib/finishResult');
before(harness.start); after(harness.stop);

const passes = () => mongoose.connection.collection('checkpointpasses');
const send = (f, who, body) => request(f.path + '/checkpoint/passes', { method: 'POST', ...who.auth, body: { clientId: randomUUID(), stationId: String(who.station?._id), passedAt: new Date().toISOString(), ...body } });
const overview = (f, who) => request(f.path + '/checkpoint', who.auth);
const review = f => request(f.path + '/checkpoint/review', { as: f.owner });
const setCutoffs = (f, station, cutoffs, as = f.owner) => request(f.path + '/stations/' + station._id + '/cutoffs', { method: 'PUT', as, body: { cutoffs } });
const dq = (f, reg, body = {}, who = { auth: { as: f.owner } }) => request(f.path + '/checkpoint/' + reg._id + '/dq', { method: 'POST', ...who.auth,
  body: { clientId: randomUUID(), expectedRevision: 0, reason: 'Chủ giải đã xem xét thiếu trạm', ...body } });
async function recorded(f, who, regs) {
  if (regs.length) await passes().insertMany(regs.map(reg => ({ eventId: f.event._id, registrationId: reg._id, stationId: who.station._id, passedAt: new Date(), accountId: who.account._id })));
}

it('hai người trực cùng trạm ghi một BIB chỉ có một lượt qua và trả giờ đã qua ban đầu', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT'), b = await actor(f, 'CHECKPOINT', { station: a.station }), reg = await ticket(f);
  const passedAt = new Date(Date.now() - 60000).toISOString();
  const responses = await Promise.all([send(f, a, { bibNumber: reg.bibNumber.toLowerCase(), passedAt }), send(f, b, { bibNumber: reg.bibNumber, passedAt })]);
  assert.deepEqual(responses.map(row => row.status).sort(), [200, 201], JSON.stringify(responses));
  assert.equal(await passes().countDocuments({ registrationId: reg._id, stationId: a.station._id }), 1);
  for (const response of responses) {
    assert.equal(response.body.pass.passedAt, passedAt);
    assert.equal(response.body.pass.registrationId, String(reg._id));
    assert.equal(response.body.pass.stationId, String(a.station._id));
  }
  assert.equal(responses.filter(row => row.body.duplicate).length, 1);
  const later = await send(f, a, { bibNumber: reg.bibNumber });
  assert.equal(later.status, 200); assert.equal(later.body.duplicate, true); assert.equal(later.body.pass.passedAt, passedAt);
});

it('gửi lại cùng UUID giữ nguyên biên nhận; đổi BIB hoặc người trực với UUID cũ bị từ chối', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT'), b = await actor(f, 'CHECKPOINT', { station: a.station }), reg = await ticket(f), other = await ticket(f);
  const body = { clientId: randomUUID(), bibNumber: reg.bibNumber, passedAt: new Date().toISOString() };
  const saved = await send(f, a, body);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const retry = await send(f, a, body); assert.equal(retry.status, 200); assert.deepEqual(retry.body, saved.body);
  for (const response of [await send(f, a, { ...body, bibNumber: other.bibNumber }), await send(f, b, body)]) {
    assert.equal(response.status, 409); assert.equal(response.body.code, 'CLIENT_ID_CONFLICT');
  }
});

it('chỉ CHECKPOINT được ghi và xem trạm đang được phân công; sai giải, sai loại trạm và thu hồi quyền bị chặn', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT'), reg = await ticket(f), foreign = await race();
  for (const role of ['WATER_STATION', 'TIMING', 'STAFF_MANAGER', 'MARSHAL', 'VOLUNTEER']) {
    const who = await actor(f, role);
    assert.equal((await send(f, who, { bibNumber: reg.bibNumber })).status, 403);
    assert.equal((await overview(f, who)).status, 403);
  }
  assert.equal((await send(foreign, a, { bibNumber: reg.bibNumber })).status, 401);
  const wrong = await actor(f, 'WATER_STATION');
  await EventAccount.updateOne({ _id: a.account._id }, { 'assignment.stationId': wrong.station._id });
  assert.equal((await overview(f, a)).status, 409);
  await EventAccount.updateOne({ _id: a.account._id }, { status: 'INACTIVE' });
  assert.equal((await send(f, a, { bibNumber: reg.bibNumber })).status, 401);
});

it('không ghi BIB của giải khác, vé hủy, cự ly không tới trạm, DNF hoặc DQ; kiểm UUID và giờ bấm', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT', { km: 15 }), foreign = await race(), other = await ticket(foreign);
  assert.equal((await send(f, a, { bibNumber: other.bibNumber })).status, 404);
  for (const change of [{ status: 'CANCELLED' }, { finishResult: { status: 'DNF' } }]) {
    const reg = await ticket(f, change); assert.equal((await send(f, a, { bibNumber: reg.bibNumber })).status, 409);
  }
  const short = await EventCategory.create({ eventId: f.event._id, code: '5K', name: '5K', distance: 5, quotaTotal: 10 });
  const shortReg = await ticket(f, { categoryId: short._id }); assert.equal((await send(f, a, { bibNumber: shortReg.bibNumber })).status, 409);
  const reg = await ticket(f);
  for (const body of [{ clientId: 'sai' }, { passedAt: 'sai' }, { passedAt: new Date(Date.now() + 300000).toISOString() }, { bibNumber: '' }, { stationId: 'sai' }]) {
    assert.equal((await send(f, a, { bibNumber: reg.bibNumber, ...body })).status, 400, JSON.stringify(body));
  }
  await Registration.collection.updateOne({ _id: reg._id }, { $set: { finishResult: { status: 'DQ' } } });
  assert.equal((await send(f, a, { bibNumber: reg.bibNumber })).status, 409);
  await Event.updateOne({ _id: f.event._id }, { status: 'COMPLETED', completedAt: new Date() });
  assert.equal((await overview(f, a)).status, 409);
});

it('V1 · gửi bù sau đổi phân công giữ trạm lúc bấm, chỉ nhận trạm đã trực trong ngày đua', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT', { km: 5 }), next = await actor(f, 'CHECKPOINT', { km: 15 }), never = await actor(f, 'CHECKPOINT', { km: 18 });
  const reg = await ticket(f), values = new Map();
  const { createStaffQueue } = await import('../src/lib/staffQueue.mjs');
  const queue = createStaffQueue({ eventId: String(f.event._id), accountId: String(a.account._id),
    storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    request: async (path, options) => {
      const response = await request(f.path + path, { method: options.method, ...a.auth, body: JSON.parse(options.body) });
      assert.equal(response.status, 201, JSON.stringify(response.body)); return response.body;
    } });
  const row = await queue.enqueue('/checkpoint/passes', { stationId: String(a.station._id), bibNumber: reg.bibNumber });
  const changed = await request(f.admin + '/staff/' + a.account._id, { method: 'PATCH', as: f.owner, body: { stationId: String(next.station._id) } });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const saved = await send(f, a, row.body);
  assert.equal(saved.status, 201, 'Lượt gửi bù phải được nhận tại trạm lúc bấm: ' + JSON.stringify(saved.body));
  assert.equal(saved.body.pass.stationId, String(a.station._id));
  assert.equal(await passes().countDocuments({ registrationId: reg._id, stationId: next.station._id }), 0);
  const denied = await send(f, a, { stationId: String(never.station._id), bibNumber: reg.bibNumber });
  assert.equal(denied.status, 409); assert.equal(denied.body.code, 'CHECKPOINT_STATION_NOT_ASSIGNED');
  await EventAccount.updateOne({ _id: a.account._id }, { $set: { 'checkpointHistory.0.assignedAt': new Date(Date.now() - 3 * 86400000), 'checkpointHistory.0.endedAt': new Date(Date.now() - 2 * 86400000) } });
  assert.equal((await send(f, a, { stationId: String(a.station._id), bibNumber: reg.bibNumber })).status, 409);
  assert.equal((await send(f, a, { stationId: String(next.station._id), bibNumber: reg.bibNumber })).status, 201);
  queue.stop();
  const legacy = await race(), old = await actor(legacy, 'CHECKPOINT'), moved = await actor(legacy, 'CHECKPOINT', { km: 15 }), legacyReg = await ticket(legacy);
  await Event.updateOne({ _id: legacy.event._id }, { 'dateInfo.raceDate': new Date(Date.now() - 86400000) });
  await EventAccount.collection.updateOne({ _id: old.account._id }, { $unset: { assignmentSince: '' }, $set: { createdAt: new Date(Date.now() - 2 * 86400000) } });
  assert.equal((await request(legacy.admin + '/staff/' + old.account._id, { method: 'PATCH', as: legacy.owner, body: { stationId: String(moved.station._id) } })).status, 200);
  assert.equal((await send(legacy, old, { bibNumber: legacyReg.bibNumber })).status, 201, 'Phân công cũ vẫn chứng minh được khoảng trực qua ngày đua');
});

it('giờ khống chế lưu chung trên trạm theo cự ly, không nhận cự ly ngoài giải hay cấu hình trùng', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT'), reg = await ticket(f), foreign = await race(), other = await ticket(foreign);
  const cutoffs = [{ categoryId: String(reg.categoryId), minutesAfterGun: 90 }];
  const result = await setCutoffs(f, a.station, cutoffs); assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual((await Station.findById(a.station._id).lean()).checkpointCutoffs, cutoffs.map(row => ({ ...row, categoryId: reg.categoryId })));
  for (const rows of [[...cutoffs, ...cutoffs], [{ categoryId: String(other.categoryId), minutesAfterGun: 90 }], [{ categoryId: String(reg.categoryId), minutesAfterGun: -1 }], [{ categoryId: String(reg.categoryId), minutesAfterGun: '90' }]]) {
    assert.equal((await setCutoffs(f, a.station, rows)).status, 400, JSON.stringify(rows));
  }
  assert.equal((await request(f.path + '/stations/' + a.station._id + '/cutoffs', { method: 'PUT', ...a.auth, body: { cutoffs } })).status, 403);
  const water = await actor(f, 'WATER_STATION'); assert.equal((await setCutoffs(f, water.station, cutoffs)).status, 400);
});

it('tiến độ đã qua/chưa qua và giờ quá hạn dùng súng đúng cự ly, đúng đợt; chỉ gợi ý DNF chờ duyệt', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT'), b = await actor(f, 'CHECKPOINT', { station: a.station });
  const old = new Date(Date.now() - 120 * 60000), recent = new Date(Date.now() - 30 * 60000);
  const regA = await ticket(f, { logistics: { hasCheckedIn: true, wave: 'A' } });
  const regB = await ticket(f, { logistics: { hasCheckedIn: true, wave: 'B' } });
  const passed = await ticket(f, { logistics: { hasCheckedIn: true, wave: 'A' } });
  await ticket(f, { logistics: { hasCheckedIn: false, wave: 'A' } });
  await ticket(f, { finishResult: { status: 'DNS' } });
  await StartGun.create([{ eventId: f.event._id, categoryId: regA.categoryId, wave: '', startedAt: old }, { eventId: f.event._id, categoryId: regA.categoryId, wave: 'B', startedAt: recent }]);
  assert.equal((await setCutoffs(f, a.station, [{ categoryId: String(regA.categoryId), minutesAfterGun: 60 }])).status, 200);
  assert.equal((await send(f, a, { bibNumber: passed.bibNumber })).status, 201);
  const response = await overview(f, b); assert.equal(response.status, 200, JSON.stringify(response.body));
  const category = response.body.categories[0]; assert.equal(category.passed, 1); assert.equal(category.notPassed, 2);
  const waveA = category.waves.find(row => row.wave === 'A'), waveB = category.waves.find(row => row.wave === 'B');
  assert.equal(waveA.cutoffAt, new Date(+old + 60 * 60000).toISOString()); assert.equal(waveA.overdue, true);
  assert.equal(waveB.cutoffAt, new Date(+recent + 60 * 60000).toISOString()); assert.equal(waveB.overdue, false);
  assert.equal(category.missing.find(row => row.bibNumber === regA.bibNumber).overdue, true);
  assert.equal(category.missing.find(row => row.bibNumber === regB.bibNumber).overdue, false);
  assert.equal((await Registration.findById(regA._id).lean()).finishResult, null);
  const pending = await report(f, a, { kind: 'DNF_PENDING', bibNumber: regA.bibNumber, payload: { reason: 'Quá giờ khống chế trạm' } });
  assert.equal(pending.status, 201, JSON.stringify(pending.body)); assert.equal((await Registration.findById(regA._id).lean()).finishResult, null);
});

it('chưa có súng hoặc chưa đặt phút khống chế thì không tự coi người chạy là quá hạn', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT'), reg = await ticket(f);
  const response = await overview(f, a); assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.categories[0].waves[0].cutoffAt, null); assert.equal(response.body.categories[0].missing[0].overdue, false);
  assert.equal((await setCutoffs(f, a.station, [{ categoryId: String(reg.categoryId), minutesAfterGun: 30 }])).status, 200);
  assert.equal((await overview(f, a)).body.categories[0].waves[0].cutoffAt, null);
});

it('cờ thiếu trạm chỉ bật từ 80% ghi nhận, không tự DQ, không tính cự ly không qua trạm', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT', { km: 15 }), regs = [];
  for (let i = 0; i < 5; i++) regs.push(await ticket(f, { finishResult: { gunTime: '2:00:00' } }));
  // Người chưa về đích dù đã qua trạm cũng không làm tăng tỉ lệ tin cậy của trạm.
  await recorded(f, a, [await ticket(f), await ticket(f)]);
  await recorded(f, a, regs.slice(0, 3));
  let response = await review(f); assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.stations[0].recordingRate, 0.6); assert.equal(response.body.stations[0].flagEnabled, false); assert.deepEqual(response.body.suspicions, []);
  await recorded(f, a, [regs[3]]);
  response = await review(f); assert.equal(response.body.stations[0].recordingRate, 0.8); assert.equal(response.body.stations[0].flagEnabled, true);
  assert.deepEqual(response.body.suspicions.map(row => row.registrationId), [String(regs[4]._id)]);
  assert.equal(response.body.suspicions[0].missingStations[0].stationId, String(a.station._id));
  assert.equal(response.body.suspicions[0].expectedRevision, 0);
  assert.equal((await Registration.findById(regs[4]._id).lean()).finishResult.gunTime, '2:00:00');
  const short = await EventCategory.create({ eventId: f.event._id, code: '5K', name: '5K', distance: 5, quotaTotal: 10 });
  await ticket(f, { categoryId: short._id, finishResult: { gunTime: '0:30:00' } });
  response = await review(f); assert.equal(response.body.stations[0].finished, 5); assert.equal(response.body.suspicions.length, 1);
  const wrong = await actor(f, 'WATER_STATION'); assert.equal((await request(f.path + '/checkpoint/review', wrong.auth)).status, 403);
});

it('màn trạm vẫn liệt kê người đã về đích nhưng thiếu lượt qua để đối chiếu, không gợi ý DNF cho họ', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT'), reg = await ticket(f, { finishResult: { status: 'FINISHED', gunTime: '2:00:00' } });
  await StartGun.create({ eventId: f.event._id, categoryId: reg.categoryId, startedAt: new Date(Date.now() - 180 * 60000) });
  await setCutoffs(f, a.station, [{ categoryId: String(reg.categoryId), minutesAfterGun: 60 }]);
  const response = await overview(f, a); assert.equal(response.status, 200, JSON.stringify(response.body));
  const missing = response.body.categories[0].missing;
  assert.equal(missing.length, 1); assert.equal(missing[0].bibNumber, reg.bibNumber);
  assert.equal(missing[0].resultStatus, 'FINISHED'); assert.equal(missing[0].canSuggestDnf, false);
});

it('chỉ còn một bộ quyền checkpoint và mẫu cấu hình phút sau giờ súng', async () => {
  const { raceOpsCapabilities } = require('../src/backend/services/raceOpsPolicy');
  const role = raceOpsCapabilities({ status: 'REGISTRATION_CLOSED' }, 'CHECKPOINT');
  assert.equal(role.canCreateCheckpointPass, true);
  assert.equal(role.canRecordCheckpoint, undefined); assert.equal(role.canReadCheckpoints, undefined); assert.equal(role.canDisqualify, undefined);
  assert.equal(Station.schema.path('cutoffs'), undefined);
  const owner = raceOpsCapabilities({ status: 'REGISTRATION_CLOSED' }, 'EVENT_ADMIN');
  assert.equal(owner.canReviewCheckpoints, true); assert.equal(owner.canConfigureCheckpoints, true); assert.equal(owner.canConfirmDq, true);
});

it('trạm chưa có người về đích không có tỉ lệ hay cờ; vé hủy và DNF không thuộc mẫu đối chiếu', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT');
  await ticket(f, { status: 'CANCELLED', finishResult: { gunTime: '2:00:00' } }); await ticket(f, { finishResult: { status: 'DNF' } });
  const response = await review(f); assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.stations[0].finished, 0); assert.equal(response.body.stations[0].recordingRate, null); assert.equal(response.body.stations[0].flagEnabled, false);
  assert.deepEqual(response.body.suspicions, []); assert.equal(await passes().countDocuments({ stationId: a.station._id }), 0);
});

it('chỉ Chủ giải xác nhận DQ sau xem xét; gửi lại không ghi đè kết quả đã đổi và lệnh cũ không đè lần sửa mới', async () => {
  const f = await race(), reg = await ticket(f, { finishResult: { gunTime: '2:00:00' } }), staff = await actor(f, 'STAFF_MANAGER');
  assert.equal((await dq(f, reg, {}, staff)).status, 403);
  assert.equal((await dq(f, reg, { expectedRevision: 9 })).status, 409);
  assert.equal((await dq(f, reg, { reason: '' })).status, 400);
  const body = { clientId: randomUUID() }, result = await dq(f, reg, body);
  assert.equal(result.status, 200, JSON.stringify(result.body)); assert.deepEqual(result.body.finishResult, { status: 'DQ' });
  assert.deepEqual((await Registration.findById(reg._id).lean()).finishResult, { status: 'DQ' });
  await Registration.updateOne({ _id: reg._id }, { finishResult: { gunTime: '2:05:00' }, $inc: { finishRevision: 1 } });
  const replay = await dq(f, reg, body); assert.deepEqual(replay.body, result.body);
  assert.equal((await Registration.findById(reg._id).lean()).finishResult.gunTime, '2:05:00');
  assert.equal((await dq(f, reg, { expectedRevision: 2 })).status, 200);
  const other = await ticket(f); assert.equal((await dq(f, other)).status, 409);
});

it('DQ được nhập từng người và hàng loạt, xếp cuối không có hạng, xuất CSV và chặn chứng nhận dù còn giờ cũ', async () => {
  assert.deepEqual(parseFinishResult({ status: 'dq' }), { value: { status: 'DQ' } });
  assert.ok(parseFinishResult({ status: 'DQ', gunTime: '2:00:00' }).error);
  assert.equal(resultStatusOf({ status: 'DQ', chipTime: '1:00:00' }), 'DQ'); assert.equal(resultTime({ status: 'DQ', gunTime: '1:00:00' }), null);
  const f = await race(), a = await ticket(f, { finishResult: { gunTime: '1:00:00' } }), b = await ticket(f, { finishResult: { gunTime: '1:10:00' } }), c = await ticket(f, { finishResult: { status: 'DNF' } });
  let saved = await request(f.admin + '/registrations/' + a._id + '/result', { method: 'PUT', as: f.owner, body: { status: 'DQ' } }); assert.equal(saved.status, 200, JSON.stringify(saved.body));
  saved = await request(f.admin + '/results/bulk', { method: 'POST', as: f.owner, body: { rows: [{ bib: c.bibNumber, status: 'DQ' }] } }); assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await Registration.collection.updateOne({ _id: a._id }, { $set: { 'finishResult.gunTime': '0:01:00' } });
  const results = await request('/events/' + f.event.slug + '/results'); assert.equal(results.status, 200);
  assert.equal(results.body.results[0].bibNumber, b.bibNumber); assert.equal(results.body.results[0].rank, 1);
  for (const row of results.body.results.slice(1)) { assert.equal(row.resultStatus, 'DQ'); assert.equal(row.rank, null); assert.equal(row.gunTime ?? null, null); }
  const exported = await request(f.admin + '/runners/export', { as: f.owner }); assert.equal(exported.status, 200);
  const row = exported.body.rows.find(item => item.bibNumber === a.bibNumber); assert.equal(row.resultStatus, 'DQ');
  assert.equal(row.gunTime, null); assert.equal(row.chipTime, null);
  const { runnersCsv } = await import('../src/lib/organizerExport.js'); assert.match(runnersCsv(exported.body.rows), /DQ \(truất quyền\)/);
  const { parseResultTable } = await import('../src/lib/resultImport.js'); assert.deepEqual(parseResultTable('BIB\tChip\tGun\tStatus\n21K-0001\tDQ').rows, [{ bib: '21K-0001', chipTime: '', gunTime: '', status: 'DQ' }]);
  const { certificateState, certificateTime, DID_NOT_FINISH_LABELS } = await import('../src/lib/certificate.js');
  const certificate = { status: 'CONFIRMED', finishResult: { status: 'DQ', gunTime: '1:00:00' } };
  assert.equal(certificateState(certificate), 'DID_NOT_FINISH'); assert.equal(certificateTime(certificate), null); assert.equal(DID_NOT_FINISH_LABELS.DQ, 'DQ (truất quyền)');
  assert.equal(await Registration.countDocuments({ eventId: f.event._id, ...finishedResultFilter() }), 1);
});

it('DQ bị trừ khỏi số còn trên đường theo từng đợt, không bị cộng vào về đích hay DNF chờ duyệt', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT'), reg = await ticket(f);
  await ticket(f); await Registration.collection.updateOne({ _id: reg._id }, { $set: { finishResult: { status: 'DQ', gunTime: '1:00:00' } } });
  await StartGun.create({ eventId: f.event._id, categoryId: reg.categoryId, startedAt: new Date(Date.now() - 3600000) });
  await report(f, a, { kind: 'DNF_PENDING', bibNumber: reg.bibNumber, payload: { reason: 'Báo cũ' } });
  const response = await request(f.path + '/race-ops/stats', { as: f.owner }); assert.equal(response.status, 200);
  const category = response.body.categories[0]; assert.equal(category.dq, 1); assert.equal(category.finished, 0); assert.equal(category.dnfPending, 0); assert.equal(category.onCourse, 1);
  assert.equal(category.waves[0].dq, 1); assert.equal(category.waves[0].onCourse, 1);
});

it('số còn khoảng ở trạm nước loại lượt qua checkpoint thật từ km trạm trở đi và không loại lượt ở phía trước', async () => {
  const f = await race(), water = await actor(f, 'WATER_STATION', { km: 10 }), beforeStation = await actor(f, 'CHECKPOINT', { km: 5 }), afterStation = await actor(f, 'CHECKPOINT', { km: 15 });
  const first = await ticket(f), second = await ticket(f); await ticket(f);
  assert.equal((await send(f, beforeStation, { bibNumber: first.bibNumber })).status, 201);
  assert.equal((await send(f, afterStation, { bibNumber: second.bibNumber })).status, 201);
  const response = await request(f.path + '/water', water.auth); assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.stations[0].remainingEstimate, 2);
});

it('màn checkpoint có đích điều hướng riêng và hàng đợi giữ giờ qua trạm khi mất sóng', async () => {
  const { staffDestination } = await import('../src/lib/staffNavigation.mjs');
  assert.equal(staffDestination({ staff: { accountType: 'CHECKPOINT' }, raceOps: { canCreateCheckpointPass: true } }), '/checkpoint');
  const { createStaffQueue } = await import('../src/lib/staffQueue.mjs');
  const values = new Map(), storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  let online = false, calls = [];
  const queue = createStaffQueue({ storage, eventId: 'e'.repeat(24), accountId: 'a'.repeat(24), now: () => Date.parse('2026-12-04T00:00:00Z'),
    request: async (path, options) => { if (!online) throw Error('Mất sóng'); calls.push({ path, body: JSON.parse(options.body) }); return { pass: {} }; } });
  const row = await queue.enqueue('/checkpoint/passes', { bibNumber: '21K-0001' }, { clockOffsetMs: 60000 });
  assert.equal(row.body.passedAt, '2026-12-04T00:01:00.000Z'); online = true; await queue.drain();
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].body, row.body); assert.equal(queue.items().length, 0); queue.stop();
});

it('hàng đợi chỉ nhận đường DQ theo mã vé và gửi lại nguyên lý do, phiên bản kết quả đã xem', async () => {
  const { createStaffQueue } = await import('../src/lib/staffQueue.mjs');
  const values = new Map(), storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  let lost = true, calls = [];
  const queue = createStaffQueue({ storage, eventId: 'e'.repeat(24), accountId: 'a'.repeat(24), request: async (path, options) => {
    calls.push({ path, body: JSON.parse(options.body) }); if (lost) throw Error('Mất phản hồi'); return { finishResult: { status: 'DQ' } };
  } });
  await assert.rejects(queue.enqueue('/checkpoint/dq', { reason: 'Đường cũ' }), /không hợp lệ/);
  const path = '/checkpoint/' + 'b'.repeat(24) + '/dq';
  const row = await queue.enqueue(path, { expectedRevision: 4, reason: 'Đã xem xét bằng chứng thiếu trạm' });
  await queue.drain(); lost = false; await queue.retry(row.clientId); await queue.drain();
  assert.deepEqual(calls[0], calls[1]); assert.equal(calls[1].body.expectedRevision, 4); assert.equal(queue.items().length, 0); queue.stop();
});

it('giờ khống chế không lấy nhầm súng của cự ly khác hoặc của đợt khác chưa có súng chung', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT');
  const half = await ticket(f, { logistics: { hasCheckedIn: true, wave: 'B' } });
  const full = await EventCategory.create({ eventId: f.event._id, name: '42K', code: '42K', distance: 42, quotaTotal: 10 });
  await ticket(f, { categoryId: full._id, logistics: { hasCheckedIn: true, wave: 'B' } });
  const old = new Date(Date.now() - 180 * 60000);
  await StartGun.create([{ eventId: f.event._id, categoryId: half.categoryId, wave: 'A', startedAt: old }, { eventId: f.event._id, categoryId: full._id, wave: 'B', startedAt: old }]);
  await setCutoffs(f, a.station, [{ categoryId: String(half.categoryId), minutesAfterGun: 60 }, { categoryId: String(full._id), minutesAfterGun: 120 }]);
  const response = await overview(f, a); assert.equal(response.status, 200);
  assert.equal(response.body.categories.find(row => row.distance === 21).waves[0].cutoffAt, null);
  assert.equal(response.body.categories.find(row => row.distance === 42).waves[0].cutoffAt, new Date(+old + 120 * 60000).toISOString());
});

it('V2 · từ chối giờ qua trước súng đúng đợt, vẫn lưu và đối chiếu lượt qua sau giờ khống chế', async () => {
  const f = await race(), a = await actor(f, 'CHECKPOINT');
  const reg = await ticket(f, { logistics: { hasCheckedIn: true, wave: 'B' } });
  const gun = new Date(Date.now() - 120 * 60000), cutoff = new Date(+gun + 60 * 60000);
  await StartGun.create([{ eventId: f.event._id, categoryId: reg.categoryId, wave: '', startedAt: new Date(+gun - 3600000) },
    { eventId: f.event._id, categoryId: reg.categoryId, wave: 'B', startedAt: gun }]);
  await setCutoffs(f, a.station, [{ categoryId: String(reg.categoryId), minutesAfterGun: 60 }]);
  const early = await send(f, a, { bibNumber: reg.bibNumber, passedAt: new Date(+gun - 1).toISOString() });
  assert.equal(early.status, 400, 'Không nhận giờ qua trước súng đợt B: ' + JSON.stringify(early.body));
  assert.equal(early.body.code, 'CHECKPOINT_BEFORE_START');
  assert.equal(await passes().countDocuments({ registrationId: reg._id }), 0);
  const late = await send(f, a, { bibNumber: reg.bibNumber, passedAt: new Date(+cutoff + 1).toISOString() });
  assert.equal(late.status, 201); assert.equal(late.body.pass.late, true); assert.equal(late.body.pass.cutoffAt, cutoff.toISOString());
  assert.equal((await overview(f, a)).body.latePasses[0].bibNumber, reg.bibNumber);
  assert.equal((await review(f)).body.latePasses[0].bibNumber, reg.bibNumber);
  const onTime = await ticket(f, { logistics: { hasCheckedIn: true, wave: 'B' } });
  const saved = await send(f, a, { bibNumber: onTime.bibNumber, passedAt: cutoff.toISOString() });
  assert.equal(saved.status, 201); assert.equal(saved.body.pass.late, false);
});
