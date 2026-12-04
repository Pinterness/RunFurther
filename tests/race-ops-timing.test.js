// P30 · Súng và vạch đích dùng API thật, chỉ ghi vào replica set trong bộ nhớ của harness.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');

process.env.JWT_SECRET = 'isolated-race-ops-timing-secret';
const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventAccount = require('../src/backend/models/EventAccount');
const EventCategory = require('../src/backend/models/EventCategory');
const Registration = require('../src/backend/models/Registration');
const { createBackendHarness } = require('./helpers/backendHarness');
const harness = createBackendHarness({ app, dbName: 'runfurther_race_ops_timing', monitorCommands: true });
const { request, createUser } = harness;
before(harness.start);
after(harness.stop);
let seq = 0;
const HOUR = 3600000;
// Dư ba phút để thời gian chờ HTTP/DB không kéo mốc thử về trong ngưỡng hợp lệ.
const gioTuongLaiBiTuChoi = (now = Date.now()) => new Date(now + 300000).toISOString();

it('mốc tương lai vẫn bị từ chối khi xử lý chậm 5 giây, ngưỡng server giữ đúng 120 giây', () => {
  const { assertClock } = require('../src/backend/lib/timingFields');
  const now = Date.parse('2026-12-03T01:00:00Z');
  assert.throws(() => assertClock(gioTuongLaiBiTuChoi(now), new Date(now + 5000)), { code: 'CLOCK_AHEAD' });
  assert.doesNotThrow(() => assertClock(new Date(now + 120000).toISOString(), new Date(now)));
  assert.throws(() => assertClock(new Date(now + 120001).toISOString(), new Date(now)), { code: 'CLOCK_AHEAD' });
});

async function race() {
  const owner = await createUser();
  const event = await Event.create({ slug: 'bam-gio-' + (++seq), name: 'Giải thử tính giờ', createdBy: owner.id,
    status: 'REGISTRATION_CLOSED', location: { city: 'Huế', venue: 'Vạch đích' },
    dateInfo: { registrationStart: new Date(Date.now() - 10 * HOUR), registrationEnd: new Date(Date.now() - 8 * HOUR), raceDate: new Date(Date.now() - 6 * HOUR) } });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
  const category = await EventCategory.create({ eventId: event._id, code: '21K', name: '21K', distance: 21, quotaTotal: 500, rules: { cutOffTimeMinutes: 60 } });
  return { owner, event, category, path: '/staff/events/' + event._id, startedAt: new Date(Date.now() - 2 * HOUR).toISOString() };
}
async function actor(f, role = 'TIMING') {
  const account = await EventAccount.create({ eventId: f.event._id, employeeName: 'Người trực ' + (++seq), accountType: role, loginCode: 'TIMING' + seq, createdBy: f.owner.id });
  return { account, headers: { 'x-login-code': account.loginCode } };
}
const auth = who => who.headers ? { headers: who.headers } : { as: who };
function start(f, change = {}, who = f.owner) {
  return request(f.path + '/start', { method: 'POST', ...auth(who), body: { categoryId: String(f.category._id), wave: '', startedAt: f.startedAt, clientId: randomUUID(), ...change } });
}
async function ticket(f, change = {}) {
  const n = ++seq;
  return Registration.create({ userId: f.owner.id, eventId: f.event._id, categoryId: f.category._id, bibNumber: '21K-' + n, qrToken: 'qr-timing-' + n,
    runnerProfile: { fullName: 'Người chạy ' + n, email: f.owner.email, phone: '0900000000', birthday: '1990-01-01' },
    payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 }, logistics: { hasCheckedIn: true, wave: 'B' }, ...change });
}
function finish(f, change = {}, who = f.owner) {
  return request(f.path + '/finish', { method: 'POST', ...auth(who), body: { bibNumber: null, categoryId: String(f.category._id), wave: 'B',
    tappedAt: new Date(Date.parse(f.startedAt) + HOUR + 987).toISOString(), clientId: randomUUID(), ...change } });
}
function edit(f, log, action, change = {}, who = f.owner) {
  return request(f.path + '/finish/' + log._id + '/' + action, { method: 'POST', ...auth(who), body: { clientId: randomUUID(), expectedRevision: log.revision, ...change } });
}
async function storedLog(id) { return mongoose.connection.collection('finishlogs').findOne({ _id: new mongoose.Types.ObjectId(id) }); }
async function resultOf(reg) { return (await Registration.findById(reg._id).lean()).finishResult; }

describe('Task 5 · Bấm súng theo cự ly và đợt', () => {
  it('lần đầu lưu lịch sử, lần hai cần xác nhận và chỉ tăng revision khi có lệnh mới', async () => {
    const f = await race(), who = await actor(f), clientId = randomUUID();
    const first = await start(f, { wave: ' B ', clientId }, who);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const gun = first.body.startGun;
    assert.equal(gun.wave, 'B'); assert.equal(gun.revision, 1); assert.equal(gun.locked, false);
    assert.equal(gun.history.length, 1); assert.equal(gun.history[0].accountId, String(who.account._id));
    assert.equal(gun.history[0].clientId, clientId); assert.equal(gun.startedAt, f.startedAt);
    const rejected = await start(f, { wave: 'B' }, who);
    assert.equal(rejected.status, 409); assert.equal(rejected.body.code, 'START_CONFIRM_REQUIRED');
    const second = await start(f, { wave: 'B', confirm: true, startedAt: new Date(Date.parse(f.startedAt) + 10000).toISOString() }, who);
    assert.equal(second.status, 200); assert.equal(second.body.startGun.revision, 2); assert.equal(second.body.startGun.history.length, 2);
    const replay = await start(f, { wave: 'B', clientId: clientId.toUpperCase() }, who);
    assert.equal(replay.status, 200); assert.deepEqual(replay.body, first.body);
    const listed = await request(f.path + '/start', { headers: who.headers });
    assert.equal(listed.status, 200); assert.equal(listed.body.startGuns[0].history.length, 2);
  });
  it('gửi đồng thời cùng UUID chỉ có một súng và trả cùng biên nhận; đổi payload hay người tạo nhận 409', async () => {
    const f = await race(), one = await actor(f), two = await actor(f), clientId = randomUUID();
    const sent = await Promise.all(Array.from({ length: 4 }, () => start(f, { clientId }, one)));
    assert.deepEqual(sent.map(item => item.status).sort(), [200, 200, 200, 201]);
    sent.forEach(item => assert.deepEqual(item.body, sent[0].body));
    for (const [change, who] of [[{ wave: 'B' }, one], [{ confirm: true }, one], [{ startedAt: new Date(Date.parse(f.startedAt) + 1000).toISOString() }, one], [{}, two]]) {
      const conflict = await start(f, { clientId, ...change }, who);
      assert.equal(conflict.status, 409); assert.equal(conflict.body.code, 'CLIENT_ID_CONFLICT');
    }
    const listed = await request(f.path + '/start', { as: f.owner });
    assert.equal(listed.body.startGuns.length, 1); assert.equal(listed.body.startGuns[0].history.length, 1);
  });
  it('hai máy bấm lần đầu cùng phạm vi chỉ một máy được tạo, đợt khác có súng riêng', async () => {
    const f = await race(), sent = await Promise.all([start(f), start(f)]);
    assert.deepEqual(sent.map(item => item.status).sort(), [201, 409]);
    assert.equal(sent.find(item => item.status === 409).body.code, 'START_CONFIRM_REQUIRED');
    assert.equal((await start(f, { wave: 'B' })).status, 201);
    const listed = await request(f.path + '/start', { as: f.owner });
    assert.deepEqual(listed.body.startGuns.map(gun => gun.wave).sort(), ['', 'B']);
  });
  it('chỉ T được bấm; O đọc được; PIN chủ giải, Super Admin, người lạ và mã giải khác bị chặn', async () => {
    const f = await race(), other = await race(), timing = await actor(f), manager = await actor(f, 'STAFF_MANAGER'), water = await actor(f, 'WATER_STATION');
    assert.equal((await start(f, {}, timing)).status, 201);
    for (const who of [manager, water]) assert.equal((await start(f, { wave: 'C' }, who)).status, 403);
    assert.equal((await request(f.path + '/start', { headers: manager.headers })).status, 200);
    assert.equal((await request(f.path + '/start', { headers: water.headers })).status, 403);
    assert.equal((await start(other, {}, timing)).status, 401);
    for (const who of [other.owner, await createUser({ role: 'SUPER_ADMIN' })]) assert.equal((await start(f, {}, who)).status, 403);
    const ownerAccount = await EventAccount.findOne({ eventId: f.event._id, accountType: 'EVENT_ADMIN' });
    assert.equal((await start(f, {}, { headers: { 'x-login-code': ownerAccount.loginCode } })).status, 403);
  });
  it('kiểm kiểu và giờ tương lai, không nhận cự ly khác giải và không âm thầm nhận query', async () => {
    const f = await race(), other = await race();
    for (const change of [{ clientId: undefined }, { clientId: 'sai' }, { categoryId: 'sai' }, { wave: undefined }, { wave: null }, { wave: 'B'.repeat(31) },
      { startedAt: undefined }, { startedAt: 123 }, { startedAt: 'sai' }, { confirm: 'true' }, { confirm: null }]) {
      const response = await start(f, change);
      assert.equal(response.status, 400, JSON.stringify(change) + ': ' + JSON.stringify(response.body)); assert.equal(response.body.code, 'RACE_OPS_INVALID');
    }
    const ahead = await start(f, { startedAt: new Date(Date.now() + 121000).toISOString() });
    assert.equal(ahead.status, 400); assert.equal(ahead.body.code, 'CLOCK_AHEAD');
    const foreign = await start(f, { categoryId: String(other.category._id) });
    assert.equal(foreign.status, 404); assert.equal(foreign.body.code, 'CATEGORY_NOT_FOUND');
    const query = await request(f.path + '/start?wave=B', { as: f.owner });
    assert.equal(query.status, 400); assert.equal(query.body.code, 'INVALID_QUERY');
  });
  it('session chỉ bật canStart lúc vận hành và không bấm súng trong cửa sổ sửa 72 giờ', async () => {
    const f = await race(), who = await actor(f);
    assert.equal((await request(f.path + '/session', { headers: who.headers })).body.raceOps.canStart, true);
    await Event.updateOne({ _id: f.event._id }, { status: 'COMPLETED', completedAt: new Date(Date.now() - HOUR) });
    const session = await request(f.path + '/session', { headers: who.headers });
    assert.equal(session.body.raceOps.canStart, false); assert.equal(session.body.raceOps.canEditFinish, true);
    const response = await start(f, {}, who);
    assert.equal(response.status, 409); assert.equal(response.body.code, 'RACE_OPS_CLOSED');
  });
  it('bấm súng không ghi Event hoặc tăng activityRevision', async () => {
    const f = await race(), writes = [], client = mongoose.connection.getClient();
    const observe = ({ command }) => { if (command.update === Event.collection.name || command.findAndModify === Event.collection.name) writes.push(command); };
    client.on('commandStarted', observe);
    try { assert.equal((await start(f)).status, 201); } finally { client.off('commandStarted', observe); }
    assert.deepEqual(writes, []);
  });
});

describe('Task 6 · Ghi đích, ghép BIB và sửa kết quả', () => {
  it('chọn súng đúng đợt trước súng chung, lấy giờ lúc bấm, làm tròn xuống và chỉ gắn cờ quá cutoff', async () => {
    const f = await race(), reg = await ticket(f);
    await start(f);
    const wave = await start(f, { wave: 'B', startedAt: new Date(Date.parse(f.startedAt) + 60000).toISOString() });
    const sent = await finish(f, { bibNumber: '  ' + reg.bibNumber.toLowerCase() + '  ' });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const { finishLog: log, registration } = sent.body;
    assert.equal(log.startGunId, wave.body.startGun._id); assert.equal(log.startGunRevision, 1);
    assert.equal(log.gunTime, '0:59:00'); assert.equal(log.gunTimeSec, 3540); assert.equal(log.cutOffExceeded, false);
    assert.equal(log.bibNumber, reg.bibNumber); assert.equal(log.wave, 'B'); assert.equal(log.registrationId, String(reg._id));
    assert.equal(log.seq, 1); assert.equal(log.revision, 1); assert.equal(log.undoneAt, null); assert.equal(log.supersededBy, null);
    assert.ok(Date.parse(log.receivedAt) - Date.parse(log.tappedAt) > 5 * 60000);
    assert.equal(log.history.length, 1); assert.equal(log.history[0].action, 'FINISH');
    assert.deepEqual(registration.finishResult, { status: 'FINISHED', gunTime: '0:59:00', gunTimeSec: 3540 });
    assert.equal((await resultOf(reg)).chipTime, undefined);
    const fallback = await finish(f, { wave: 'C', tappedAt: new Date(Date.parse(f.startedAt) + HOUR + 1000).toISOString() });
    assert.equal(fallback.status, 201); assert.equal(fallback.body.finishLog.gunTimeSec, 3601); assert.equal(fallback.body.finishLog.cutOffExceeded, true);
    const noBibHints = await finish(f, { bibNumber: (await ticket(f)).bibNumber, categoryId: undefined, wave: undefined });
    assert.equal(noBibHints.status, 201, JSON.stringify(noBibHints.body));
  });
  it('hai máy cùng BIB chỉ một máy thắng và máy thua nhận giờ đang có, không tạo log mồ côi', async () => {
    const f = await race(), reg = await ticket(f), first = await actor(f), second = await actor(f);
    await start(f);
    const sent = await Promise.all([finish(f, { bibNumber: reg.bibNumber }, first), finish(f, { bibNumber: reg.bibNumber }, second)]);
    assert.deepEqual(sent.map(item => item.status).sort(), [201, 409]);
    const winner = sent.find(item => item.status === 201), loser = sent.find(item => item.status === 409);
    assert.equal(loser.body.code, 'FINISH_EXISTS');
    assert.deepEqual(loser.body.details, { finishLogId: winner.body.finishLog._id, revision: 1, finishResult: winner.body.registration.finishResult });
    assert.equal(await mongoose.connection.collection('finishlogs').countDocuments({ eventId: f.event._id }), 1);
  });
  it('gửi lại sau mất phản hồi giữ nguyên biên nhận kể cả sau gán/hoàn tác; UUID ràng buộc payload, người và loại lệnh', async () => {
    const f = await race(), reg = await ticket(f), clientId = randomUUID(), who = await actor(f);
    await start(f);
    const sent = await Promise.all(Array.from({ length: 3 }, () => finish(f, { clientId }, who)));
    assert.deepEqual(sent.map(item => item.status).sort(), [200, 200, 201]);
    const first = sent.find(item => item.status === 201);
    sent.forEach(item => assert.deepEqual(item.body, first.body));
    const assigned = await edit(f, first.body.finishLog, 'assign-bib', { bibNumber: reg.bibNumber }, who);
    assert.equal(assigned.status, 200);
    const undone = await edit(f, assigned.body.finishLog, 'undo', {}, who);
    assert.equal(undone.status, 200);
    const replay = await finish(f, { clientId: clientId.toUpperCase(), wave: ' B ' }, who);
    assert.equal(replay.status, 200); assert.deepEqual(replay.body, first.body);
    for (const response of [await finish(f, { clientId, wave: 'C' }, who), await finish(f, { clientId }), await start(f, { clientId }, who)]) {
      assert.equal(response.status, 409); assert.equal(response.body.code, 'CLIENT_ID_CONFLICT');
    }
    assert.equal((await storedLog(first.body.finishLog._id)).history.length, 3);
  });
  it('cấp seq tăng nguyên tử toàn giải, không dùng lại số đã hoàn tác và cự ly khác không có dãy riêng', async () => {
    const f = await race(); await start(f);
    const sent = await Promise.all(Array.from({ length: 8 }, () => finish(f)));
    sent.forEach(item => assert.equal(item.status, 201, JSON.stringify(item.body)));
    assert.deepEqual(sent.map(item => item.body.finishLog.seq).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal((await edit(f, sent[0].body.finishLog, 'undo')).status, 200);
    const category = await EventCategory.create({ eventId: f.event._id, code: '5K', name: '5K', distance: 5, quotaTotal: 10 });
    const next = { ...f, category }; await start(next);
    assert.equal((await finish(next)).body.finishLog.seq, 9);
  });
  it('từ chối BIB khác giải/vé mất hiệu lực, thiếu súng, giờ trước súng và giờ tương lai quá 120 giây', async () => {
    const f = await race(), other = await race(), foreign = await ticket(other), reg = await ticket(f);
    let response = await finish(f, { bibNumber: foreign.bibNumber });
    assert.equal(response.status, 404); assert.equal(response.body.code, 'BIB_NOT_FOUND');
    response = await finish(f, { bibNumber: reg.bibNumber });
    assert.equal(response.status, 409); assert.equal(response.body.code, 'START_REQUIRED');
    await start(f);
    for (const status of ['PENDING_TRANSFER', 'TRANSFERRED', 'CANCELLED']) {
      await Registration.updateOne({ _id: reg._id }, { status });
      response = await finish(f, { bibNumber: reg.bibNumber });
      assert.equal(response.status, 409); assert.equal(response.body.code, 'REGISTRATION_INELIGIBLE');
    }
    for (const [tappedAt, code] of [[new Date(Date.parse(f.startedAt) - 1).toISOString(), 'FINISH_BEFORE_START'], [gioTuongLaiBiTuChoi(), 'CLOCK_AHEAD']]) {
      response = await finish(f, { tappedAt }); assert.equal(response.status, 400); assert.equal(response.body.code, code);
    }
    assert.equal(await mongoose.connection.collection('finishlogs').countDocuments({ eventId: f.event._id }), 0);
  });
  it('không nhận kiểu sai, thiếu phạm vi khi chưa rõ BIB hoặc cự ly/đợt gửi lên lệch BIB', async () => {
    const f = await race(), reg = await ticket(f); await start(f);
    for (const change of [{ bibNumber: 12 }, { bibNumber: '' }, { bibNumber: 'a'.repeat(31) }, { bibNumber: undefined }, { categoryId: undefined }, { wave: undefined },
      { tappedAt: null }, { tappedAt: 123 }, { tappedAt: '2026-02-30T00:00:00.000Z' }, { clientId: 'sai' }, { overwrite: 'true' },
      { bibNumber: reg.bibNumber, wave: 'C' }, { bibNumber: reg.bibNumber, categoryId: String(new mongoose.Types.ObjectId()) }]) {
      const response = await finish(f, change);
      assert.equal(response.status, 400, JSON.stringify(change) + ': ' + JSON.stringify(response.body)); assert.equal(response.body.code, 'RACE_OPS_INVALID');
    }
  });
  it('gán BIB tăng revision, lưu trước/sau và gửi lại không thêm lịch sử; log đã gán hoặc revision cũ bị chặn', async () => {
    const f = await race(), reg = await ticket(f); await start(f);
    const sent = await finish(f), log = sent.body.finishLog, clientId = randomUUID();
    const assigned = await edit(f, log, 'assign-bib', { bibNumber: ' ' + reg.bibNumber.toLowerCase() + ' ', clientId });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    assert.equal(assigned.body.finishLog.revision, 2); assert.equal(assigned.body.registration._id, String(reg._id));
    assert.equal(assigned.body.finishLog.history[1].before.bibNumber, null); assert.equal(assigned.body.finishLog.history[1].after.bibNumber, reg.bibNumber);
    const replay = await edit(f, log, 'assign-bib', { bibNumber: reg.bibNumber, clientId });
    assert.deepEqual(replay.body, assigned.body);
    const stale = await edit(f, log, 'assign-bib', { bibNumber: reg.bibNumber });
    assert.equal(stale.status, 409); assert.equal(stale.body.code, 'FINISH_CHANGED');
    const already = await edit(f, assigned.body.finishLog, 'assign-bib', { bibNumber: reg.bibNumber });
    assert.equal(already.status, 409); assert.equal(already.body.code, 'FINISH_ALREADY_ASSIGNED');
    for (const expectedRevision of [undefined, 0, 1.5, '2']) assert.equal((await edit(f, log, 'undo', { expectedRevision })).status, 400);
  });
  it('hai người ghép hai log vào cùng BIB hoặc ghép cùng log vào hai BIB chỉ có một cập nhật thắng', async () => {
    const f = await race(), one = await ticket(f), two = await ticket(f); await start(f);
    const logs = await Promise.all([finish(f), finish(f)]);
    const sameBib = await Promise.all(logs.map(item => edit(f, item.body.finishLog, 'assign-bib', { bibNumber: one.bibNumber })));
    assert.deepEqual(sameBib.map(item => item.status).sort(), [200, 409]);
    assert.equal(sameBib.find(item => item.status === 409).body.code, 'FINISH_EXISTS');
    const freeLog = logs[sameBib.findIndex(item => item.status === 409)].body.finishLog;
    const third = await ticket(f);
    const sameLog = await Promise.all([edit(f, freeLog, 'assign-bib', { bibNumber: two.bibNumber }), edit(f, freeLog, 'assign-bib', { bibNumber: third.bibNumber })]);
    assert.deepEqual(sameLog.map(item => item.status).sort(), [200, 409]);
    assert.equal(sameLog.find(item => item.status === 409).body.code, 'FINISH_CHANGED');
    const changed = [await resultOf(two), await resultOf(third)].filter(Boolean); assert.equal(changed.length, 1);
  });
  it('ghép BIB phải đúng cự ly/đợt và vé trong giải; log giải khác không sửa được', async () => {
    const f = await race(), other = await race(), reg = await ticket(f, { logistics: { wave: 'C' } }); await start(f);
    const log = (await finish(f)).body.finishLog;
    const mismatch = await edit(f, log, 'assign-bib', { bibNumber: reg.bibNumber });
    assert.equal(mismatch.status, 400); assert.equal(mismatch.body.code, 'RACE_OPS_INVALID');
    const foreign = await edit(other, log, 'undo');
    assert.equal(foreign.status, 404); assert.equal(foreign.body.code, 'FINISH_NOT_FOUND');
    const missing = await edit(f, log, 'assign-bib', { bibNumber: 'KHONG-CO' });
    assert.equal(missing.status, 404); assert.equal(missing.body.code, 'BIB_NOT_FOUND');
  });
  it('B3 · gỡ BIB sau 60 giây xóa kết quả người sai, giữ giờ và gán lại đúng người', async () => {
    const f = await race(), wrong = await ticket(f), right = await ticket(f), who = await actor(f); await start(f);
    const tapped = (await finish(f, {}, who)).body.finishLog;
    const assigned = await edit(f, tapped, 'assign-bib', { bibNumber: wrong.bibNumber }, who), log = assigned.body.finishLog;
    assert.equal(assigned.status, 200);
    await mongoose.connection.collection('finishlogs').updateOne({ _id: new mongoose.Types.ObjectId(log._id) }, { $set: { receivedAt: new Date(Date.now() - 61000) } });
    const expired = await edit(f, log, 'undo', {}, who);
    assert.equal(expired.status, 409); assert.equal(expired.body.code, 'UNDO_EXPIRED');
    const before = await request('/events/' + f.event.slug + '/results');
    assert.deepEqual(before.body.results.map(row => [row.bibNumber, row.rank]), [[wrong.bibNumber, 1]]);
    const clientId = randomUUID(), command = { clientId, reason: '  Đọc nhầm số áo  ' };
    const removed = await edit(f, log, 'unassign-bib', command, who);
    assert.equal(removed.status, 200, 'Không gỡ được BIB sau 60 giây');
    const free = removed.body.finishLog;
    assert.equal(free.bibNumber, null); assert.equal(free.registrationId, null); assert.equal(removed.body.registration, null);
    assert.equal(free.seq, log.seq); assert.equal(free.tappedAt, log.tappedAt); assert.equal(free.gunTime, log.gunTime); assert.equal(free.gunTimeSec, log.gunTimeSec);
    assert.equal(free.undoneAt, null); assert.equal(free.supersededBy, null); assert.equal(free.revision, log.revision + 1);
    const entry = free.history.at(-1);
    assert.equal(entry.action, 'unassign'); assert.equal(entry.clientId, clientId); assert.equal(entry.accountId, String(who.account._id)); assert.ok(entry.at);
    assert.equal(entry.reason, 'Đọc nhầm số áo'); assert.equal(entry.before.bibNumber, wrong.bibNumber); assert.equal(entry.after.bibNumber, null); assert.equal(entry.after.registrationId, null);
    assert.equal(await resultOf(wrong), null);
    assert.deepEqual((await request('/events/' + f.event.slug + '/results')).body.results, []);
    const corrected = await edit(f, free, 'assign-bib', { bibNumber: right.bibNumber }, who);
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body)); assert.equal(corrected.body.finishLog.bibNumber, right.bibNumber);
    const after = await request('/events/' + f.event.slug + '/results');
    assert.deepEqual(after.body.results.map(row => [row.bibNumber, row.rank]), [[right.bibNumber, 1]]);
    const replay = await edit(f, log, 'unassign-bib', command, who);
    assert.equal(replay.status, 200); assert.deepEqual(replay.body, removed.body);
    assert.equal((await storedLog(log._id)).history.filter(row => row.action === 'unassign').length, 1);
    assert.equal((await resultOf(right)).status, 'FINISHED');
    const listed = (await request(f.path + '/finish', { headers: who.headers })).body.finishLogs.find(row => row._id === log._id);
    assert.equal(listed.bibNumber, right.bibNumber);
  });
  it('B3 · gỡ BIB khôi phục kết quả nhập tay và log trước, gán lại không khôi phục nhầm người cũ', async () => {
    const f = await race(); await start(f);
    for (const previous of [{ chipTime: '0:58:00', gunTime: '0:59:00', overallRank: 3 }, { status: 'DNF' }]) {
      const reg = await ticket(f, { finishResult: previous });
      const overwritten = await finish(f, { bibNumber: reg.bibNumber, overwrite: true, expectedFinishLogId: null, reason: 'Đối chiếu BIB' });
      const removed = await edit(f, overwritten.body.finishLog, 'unassign-bib', { reason: 'Gán nhầm người' });
      assert.equal(removed.status, 200, JSON.stringify(removed.body)); assert.deepEqual(await resultOf(reg), previous);
    }
    const wrong = await ticket(f), right = await ticket(f);
    const first = await finish(f, { bibNumber: wrong.bibNumber });
    const second = await finish(f, { bibNumber: wrong.bibNumber, overwrite: true, expectedFinishLogId: first.body.finishLog._id, reason: 'Đối chiếu lượt đích' });
    const removed = await edit(f, second.body.finishLog, 'unassign-bib', { reason: 'Lượt này của người khác' });
    assert.equal(removed.status, 200, JSON.stringify(removed.body)); assert.deepEqual(await resultOf(wrong), first.body.registration.finishResult);
    const restored = await storedLog(first.body.finishLog._id);
    assert.equal(restored.supersededBy, null); assert.equal(restored.history.at(-1).action, 'RESTORE');
    const corrected = await edit(f, removed.body.finishLog, 'assign-bib', { bibNumber: right.bibNumber });
    assert.equal(corrected.status, 200);
    assert.equal((await edit(f, corrected.body.finishLog, 'undo')).status, 200);
    assert.equal(await resultOf(right), null); assert.deepEqual(await resultOf(wrong), first.body.registration.finishResult);
    assert.equal((await edit(f, restored, 'undo')).status, 200); assert.equal(await resultOf(wrong), null);
  });
  it('B3 · gỡ BIB kiểm lý do, revision, log hiện hành, phạm vi giải và vai trò', async () => {
    const f = await race(), other = await race(), reg = await ticket(f), who = await actor(f), manager = await actor(f, 'STAFF_MANAGER'); await start(f);
    const log = (await finish(f, { bibNumber: reg.bibNumber }, who)).body.finishLog;
    for (const change of [{ reason: undefined }, { reason: null }, { reason: {} }, { reason: '   ' }, { reason: 'a'.repeat(501) }, { expectedRevision: undefined }, { expectedRevision: '1' }, { expectedRevision: 0 }, { clientId: 'sai' }]) {
      const response = await edit(f, log, 'unassign-bib', { reason: 'Nhầm BIB', ...change }, who);
      assert.equal(response.status, 400, 'Lệnh gỡ BIB không hợp lệ chưa bị chặn'); assert.equal(response.body.code, 'RACE_OPS_INVALID');
    }
    const stale = await edit(f, log, 'unassign-bib', { reason: 'Nhầm BIB', expectedRevision: log.revision + 1 }, who);
    assert.equal(stale.status, 409); assert.equal(stale.body.code, 'FINISH_CHANGED');
    for (const target of [log, { ...log, _id: new mongoose.Types.ObjectId().toString() }]) {
      const missing = await edit(other, target, 'unassign-bib', { reason: 'Nhầm BIB' });
      assert.equal(missing.status, 404); assert.equal(missing.body.code, 'FINISH_NOT_FOUND');
    }
    const denied = await edit(f, log, 'unassign-bib', { reason: 'Nhầm BIB' }, manager);
    assert.equal(denied.status, 403);
    const free = (await finish(f, {}, who)).body.finishLog;
    const notAssigned = await edit(f, free, 'unassign-bib', { reason: 'Nhầm BIB' }, who);
    assert.equal(notAssigned.status, 409); assert.equal(notAssigned.body.code, 'FINISH_NOT_ASSIGNED');
    const undone = await edit(f, free, 'undo', {}, who);
    const inactive = await edit(f, undone.body.finishLog, 'unassign-bib', { reason: 'Nhầm BIB' }, who);
    assert.equal(inactive.status, 409); assert.equal(inactive.body.code, 'FINISH_CHANGED');
    const replaced = await finish(f, { bibNumber: reg.bibNumber, overwrite: true, expectedFinishLogId: log._id, reason: 'Đối chiếu' }, who);
    const superseded = await edit(f, await storedLog(log._id), 'unassign-bib', { reason: 'Nhầm BIB' }, who);
    assert.equal(superseded.status, 409); assert.equal(superseded.body.code, 'FINISH_CHANGED');
    assert.equal((await resultOf(reg)).gunTime, replaced.body.finishLog.gunTime);
  });
  it('B3 · gỡ BIB không xóa kết quả đã được máy khác sửa kể cả cùng nội dung', async () => {
    const f = await race(); await start(f);
    for (const same of [false, true]) {
      const reg = await ticket(f), sent = await finish(f, { bibNumber: reg.bibNumber }), log = sent.body.finishLog;
      const gunTime = same ? log.gunTime : '0:55:00';
      const changed = await request('/admin/events/' + f.event._id + '/registrations/' + reg._id + '/result', { method: 'PUT', as: f.owner, body: { gunTime } });
      assert.equal(changed.status, 200);
      const removed = await edit(f, log, 'unassign-bib', { reason: 'Nhầm BIB' });
      assert.equal(removed.status, 409); assert.equal(removed.body.code, 'FINISH_CHANGED');
      assert.deepEqual(await resultOf(reg), { status: 'FINISHED', gunTime }); assert.equal((await storedLog(log._id)).bibNumber, reg.bibNumber);
    }
  });
  it('B3 · gỡ BIB đồng thời chỉ lưu một lần và hai máy sửa cùng log chỉ một máy thắng', async () => {
    const f = await race(), reg = await ticket(f); await start(f);
    const log = (await finish(f, { bibNumber: reg.bibNumber })).body.finishLog, clientId = randomUUID();
    const sent = await Promise.all(Array.from({ length: 3 }, () => edit(f, log, 'unassign-bib', { clientId, reason: 'Nhầm BIB' })));
    assert.deepEqual(sent.map(row => row.status), [200, 200, 200]); sent.forEach(row => assert.deepEqual(row.body, sent[0].body));
    assert.equal((await storedLog(log._id)).history.filter(row => row.action === 'unassign').length, 1);
    const assigned = await edit(f, sent[0].body.finishLog, 'assign-bib', { bibNumber: reg.bibNumber });
    const raced = await Promise.all(Array.from({ length: 2 }, () => edit(f, assigned.body.finishLog, 'unassign-bib', { reason: 'Nhầm BIB' })));
    assert.deepEqual(raced.map(row => row.status).sort(), [200, 409]); assert.equal(raced.find(row => row.status === 409).body.code, 'FINISH_CHANGED');
    assert.equal(await resultOf(reg), null);
  });
  it('B3 · gỡ BIB trong cửa sổ sửa 72 giờ và khóa đúng mã khi hết hạn', async () => {
    const f = await race(), who = await actor(f), one = await ticket(f), two = await ticket(f); await start(f);
    const first = (await finish(f, { bibNumber: one.bibNumber }, who)).body.finishLog;
    const second = (await finish(f, { bibNumber: two.bibNumber }, who)).body.finishLog;
    await Event.updateOne({ _id: f.event._id }, { status: 'COMPLETED', completedAt: new Date(Date.now() - HOUR) });
    const removed = await edit(f, first, 'unassign-bib', { reason: 'Đối chiếu sau giải' }, who);
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    await Event.updateOne({ _id: f.event._id }, { completedAt: new Date(Date.now() - 72 * HOUR) });
    const expired = await edit(f, second, 'unassign-bib', { reason: 'Đối chiếu sau giải' }, who);
    assert.equal(expired.status, 409); assert.equal(expired.body.code, 'RACE_OPS_CLOSED'); assert.equal((await resultOf(two)).status, 'FINISHED');
  });
  it('ghi đè tạo log mới có lý do, giữ log cũ, hoàn tác khôi phục đúng kết quả và log trước', async () => {
    const f = await race(), reg = await ticket(f); await start(f);
    const first = await finish(f, { bibNumber: reg.bibNumber }), old = first.body.finishLog;
    const command = { bibNumber: reg.bibNumber, overwrite: true, expectedFinishLogId: old._id, reason: '  Đọc nhầm lượt  ', tappedAt: new Date(Date.parse(f.startedAt) + 3700000).toISOString(), clientId: randomUUID() };
    const second = await finish(f, command);
    assert.equal(second.status, 201, JSON.stringify(second.body)); assert.notEqual(second.body.finishLog._id, old._id);
    const savedOld = await storedLog(old._id);
    assert.equal(String(savedOld.supersededBy), second.body.finishLog._id); assert.equal(savedOld.gunTimeSec, old.gunTimeSec);
    assert.equal(savedOld.history.at(-1).action, 'SUPERSEDE'); assert.equal(second.body.finishLog.history[0].reason, 'Đọc nhầm lượt');
    assert.equal(second.body.finishLog.history[0].before.bibNumber, reg.bibNumber);
    assert.deepEqual(second.body.finishLog.history[0].before.finishResult, first.body.registration.finishResult);
    const stale = await finish(f, { ...command, clientId: randomUUID() });
    assert.equal(stale.status, 409); assert.equal(stale.body.code, 'FINISH_CHANGED'); assert.equal(stale.body.details.finishLogId, second.body.finishLog._id);
    const clientId = randomUUID();
    const undo = await edit(f, second.body.finishLog, 'undo', { clientId });
    assert.equal(undo.status, 200); assert.deepEqual(undo.body.registration.finishResult, first.body.registration.finishResult);
    assert.equal((await storedLog(old._id)).supersededBy, null);
    assert.ok(undo.body.finishLog.undoneAt); assert.equal(undo.body.finishLog.history.at(-1).action, 'UNDO');
    assert.deepEqual((await edit(f, second.body.finishLog, 'undo', { clientId })).body, undo.body);
    const replay = await finish(f, command); assert.equal(replay.status, 200); assert.deepEqual(replay.body, second.body);
  });
  it('kết quả chip cũ không có status vẫn chặn ghi thường; ghi đè rồi hoàn tác khôi phục nguyên kết quả cũ', async () => {
    const f = await race(), legacy = { chipTime: '0:58:00', gunTime: '0:59:00', overallRank: 3 }, reg = await ticket(f, { finishResult: legacy }); await start(f);
    const blocked = await finish(f, { bibNumber: reg.bibNumber });
    assert.equal(blocked.status, 409); assert.equal(blocked.body.code, 'FINISH_EXISTS');
    assert.deepEqual(blocked.body.details, { finishLogId: null, revision: null, finishResult: legacy });
    for (const change of [{ expectedFinishLogId: undefined, reason: 'Sửa giờ' }, { expectedFinishLogId: null, reason: '' }, { expectedFinishLogId: null, reason: 'a'.repeat(501) }]) {
      assert.equal((await finish(f, { bibNumber: reg.bibNumber, overwrite: true, ...change })).status, 400);
    }
    const replaced = await finish(f, { bibNumber: reg.bibNumber, overwrite: true, expectedFinishLogId: null, reason: 'Đối chiếu vạch đích' });
    assert.equal(replaced.status, 201); assert.equal(replaced.body.registration.finishResult.chipTime, undefined);
    const undo = await edit(f, replaced.body.finishLog, 'undo');
    assert.equal(undo.status, 200); assert.deepEqual(await resultOf(reg), legacy);
  });
  it('hoàn tác tính 60 giây từ lúc nhận, chưa rõ BIB cũng hoàn tác được; hết hạn hoặc log cũ không sửa được', async () => {
    const f = await race(); await start(f);
    const first = (await finish(f)).body.finishLog;
    assert.equal((await edit(f, first, 'undo')).status, 200);
    const again = await edit(f, first, 'undo'); assert.equal(again.status, 409); assert.equal(again.body.code, 'FINISH_CHANGED');
    const late = (await finish(f)).body.finishLog;
    await mongoose.connection.collection('finishlogs').updateOne({ _id: new mongoose.Types.ObjectId(late._id) }, { $set: { receivedAt: new Date(Date.now() - 61000) } });
    const expired = await edit(f, late, 'undo'); assert.equal(expired.status, 409); assert.equal(expired.body.code, 'UNDO_EXPIRED');
  });
  it('hoàn tác không xóa kết quả vừa được ban tổ chức sửa ở đường P25', async () => {
    const f = await race(), reg = await ticket(f); await start(f);
    const log = (await finish(f, { bibNumber: reg.bibNumber })).body.finishLog;
    const changed = await request('/admin/events/' + f.event._id + '/registrations/' + reg._id + '/result', { method: 'PUT', as: f.owner, body: { chipTime: '0:55:00', gunTime: '0:56:00' } });
    assert.equal(changed.status, 200);
    const undo = await edit(f, log, 'undo'); assert.equal(undo.status, 409); assert.equal(undo.body.code, 'FINISH_CHANGED');
    assert.deepEqual(await resultOf(reg), { status: 'FINISHED', chipTime: '0:55:00', gunTime: '0:56:00' });
    assert.equal((await storedLog(log._id)).undoneAt, null);
  });
  it('lưu lại cùng nội dung qua P25 vẫn là lần sửa mới, hoàn tác ở trạm không được xóa', async () => {
    const f = await race(), reg = await ticket(f); await start(f);
    const first = await finish(f, { bibNumber: reg.bibNumber });
    const saved = await request('/admin/events/' + f.event._id + '/results/bulk', { method: 'POST', as: f.owner,
      body: { rows: [{ bib: reg.bibNumber, gunTime: first.body.registration.finishResult.gunTime }] } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const undo = await edit(f, first.body.finishLog, 'undo'); assert.equal(undo.status, 409); assert.equal(undo.body.code, 'FINISH_CHANGED');
    assert.equal((await resultOf(reg)).gunTime, first.body.finishLog.gunTime);
  });
  it('FinishLog đầu tiên khóa súng cả khi chưa rõ BIB và đã hoàn tác, không thêm súng đợt để đổi mốc cũ', async () => {
    const f = await race(); const gun = await start(f);
    const log = (await finish(f)).body.finishLog;
    await edit(f, log, 'undo');
    for (const wave of ['', 'B']) {
      const blocked = await start(f, { wave, confirm: true }); assert.equal(blocked.status, 409); assert.equal(blocked.body.code, 'START_LOCKED');
    }
    assert.equal((await start(f, { wave: 'C' })).status, 201);
    const listed = await request(f.path + '/start', { as: f.owner });
    assert.equal(listed.body.startGuns.find(item => item._id === gun.body.startGun._id).locked, true);
  });
  it('bấm lại/thêm súng đợt đồng thời ghi đích chỉ có một thứ tự hợp lệ, không lệch giờ log và súng', async () => {
    for (const wave of ['', 'B', 'B']) {
      const f = await race(); await start(f);
      const newStart = new Date(Date.parse(f.startedAt) + 30000).toISOString();
      const [reset, finished] = await Promise.all([start(f, { wave, confirm: true, startedAt: newStart }), finish(f)]);
      assert.equal(finished.status, 201, JSON.stringify(finished.body));
      assert.ok([200, 201, 409].includes(reset.status), JSON.stringify(reset.body));
      if (reset.status === 409) assert.equal(reset.body.code, 'START_LOCKED');
      const guns = (await request(f.path + '/start', { as: f.owner })).body.startGuns;
      const used = guns.find(item => item._id === finished.body.finishLog.startGunId);
      assert.equal(finished.body.finishLog.startGunRevision, used.revision);
      assert.equal(finished.body.finishLog.gunTimeSec, Math.floor((Date.parse(finished.body.finishLog.tappedAt) - Date.parse(used.startedAt)) / 1000));
      assert.equal(used.locked, true);
    }
  });
  it('súng một đợt đã khóa không chặn sửa súng chung khi log chỉ dùng súng đợt riêng', async () => {
    const f = await race(); await start(f); await start(f, { wave: 'B' }); assert.equal((await finish(f)).status, 201);
    const changed = await start(f, { confirm: true }); assert.equal(changed.status, 200, JSON.stringify(changed.body));
  });
  it('danh sách có log hoàn tác/thay thế, cursor ổn định khi hơn 200 log cùng mili giây', async () => {
    const f = await race(); await start(f);
    const log = (await finish(f)).body.finishLog; await edit(f, log, 'undo');
    const stored = await storedLog(log._id), at = new Date(Date.now() - 1000);
    const copies = Array.from({ length: 202 }, (_, index) => ({ ...stored, _id: new mongoose.Types.ObjectId(), clientId: randomUUID(), seq: index + 2, createdAt: at, updatedAt: at }));
    await mongoose.connection.collection('finishlogs').insertMany(copies);
    const first = await request(f.path + '/finish?since=' + encodeURIComponent(at.toISOString()), { as: f.owner });
    assert.equal(first.status, 200); assert.equal(first.body.finishLogs.length, 200); assert.equal(first.body.hasMore, true);
    const second = await request(f.path + '/finish?' + new URLSearchParams({ since: first.body.nextSince, afterId: first.body.nextId }), { as: f.owner });
    assert.equal(second.status, 200); assert.equal(second.body.finishLogs.length, 3); assert.equal(second.body.hasMore, false); assert.equal(second.body.nextId, null);
    assert.equal(new Set([...first.body.finishLogs, ...second.body.finishLogs].map(item => item._id)).size, 203);
    assert.ok(second.body.finishLogs.some(item => item._id === log._id && item.undoneAt));
    for (const query of ['afterId=' + log._id, 'since=sai', 'since=0&afterId=sai', 'limit=1', 'since=a&since=b']) {
      const response = await request(f.path + '/finish?' + query, { as: f.owner }); assert.equal(response.status, 400); assert.equal(response.body.code, 'INVALID_QUERY');
    }
  });
  it('sau COMPLETED trong 72 giờ chỉ đọc và sửa, không ghi lượt mới; hết hạn thì mọi đường tính giờ đóng', async () => {
    const f = await race(), who = await actor(f), reg = await ticket(f); await start(f);
    const first = await finish(f, { bibNumber: reg.bibNumber }, who);
    const unassigned = await finish(f, {}, who);
    await Event.updateOne({ _id: f.event._id }, { status: 'COMPLETED', completedAt: new Date(Date.now() - HOUR) });
    const fresh = await finish(f, {}, who); assert.equal(fresh.status, 409); assert.equal(fresh.body.code, 'RACE_OPS_CLOSED');
    for (const path of ['/finish', '/start']) assert.equal((await request(f.path + path, { headers: who.headers })).status, 200);
    const replaced = await finish(f, { bibNumber: reg.bibNumber, overwrite: true, expectedFinishLogId: first.body.finishLog._id, reason: 'Đối chiếu sau giải' }, who);
    assert.equal(replaced.status, 201, JSON.stringify(replaced.body));
    const next = await ticket(f);
    assert.equal((await edit(f, unassigned.body.finishLog, 'assign-bib', { bibNumber: next.bibNumber }, who)).status, 200);
    await Event.updateOne({ _id: f.event._id }, { completedAt: new Date(Date.now() - 72 * HOUR) });
    assert.equal((await request(f.path + '/finish', { headers: who.headers })).status, 409);
    assert.equal((await edit(f, replaced.body.finishLog, 'undo', {}, who)).status, 409);
  });
  it('chỉ T được ghi/đọc/sửa đích và không ghi khóa Event', async () => {
    const f = await race(), manager = await actor(f, 'STAFF_MANAGER'), who = await actor(f); await start(f);
    assert.equal((await finish(f, {}, manager)).status, 403);
    assert.equal((await request(f.path + '/finish', { headers: manager.headers })).status, 403);
    const writes = [], client = mongoose.connection.getClient();
    const observe = ({ command }) => { if (command.update === Event.collection.name || command.findAndModify === Event.collection.name) writes.push(command); };
    client.on('commandStarted', observe);
    try {
      const sent = await finish(f, {}, who); assert.equal(sent.status, 201);
      assert.equal((await edit(f, sent.body.finishLog, 'undo', {}, who)).status, 200);
    } finally { client.off('commandStarted', observe); }
    assert.deepEqual(writes, []);
  });
  it('ghi 60 lượt đích vẫn đọc được bảng tin; chạm trần 240 lệnh ghi vẫn gửi được báo khẩn', async () => {
    const f = await race(), who = await actor(f);
    const station = await require('../src/backend/models/Station').create({ eventId: f.event._id, name: 'Vạch đích', kind: 'TIMING', km: 21 });
    await EventAccount.updateOne({ _id: who.account._id }, { assignment: { stationId: station._id, locationName: station.name, km: station.km } });
    await start(f);
    const command = { clientId: randomUUID() };
    for (let i = 0; i < 60; i++) {
      const response = await finish(f, i === 0 ? command : {}, who);
      assert.equal(response.status, 201, 'Lượt đích thứ ' + (i + 1));
    }
    for (const path of ['/finish', '/broadcasts']) assert.equal((await request(f.path + path, { headers: who.headers })).status, 200);
    for (let i = 60; i < 240; i++) assert.equal((await finish(f, command, who)).status, 200, 'Lệnh ghi thứ ' + (i + 1));
    const limited = await fetch(harness.baseUrl() + f.path + '/finish', { method: 'POST', headers: { ...who.headers, 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
    assert.equal(limited.status, 429); assert.match(limited.headers.get('retry-after'), /^\d+$/);
    const urgent = await request(f.path + '/reports', { method: 'POST', headers: who.headers, body: { clientId: randomUUID(), kind: 'URGENT', payload: { message: 'Cần y tế ở đích' } } });
    assert.equal(urgent.status, 201, JSON.stringify(urgent.body));
    assert.equal((await request(f.path + '/finish', { headers: who.headers })).status, 200);
  });
  it('đọc đủ 300 lần mỗi phút theo tài khoản; thăm dò chung trần đọc và không chặn ghi đích', async () => {
    const f = await race(), who = await actor(f), other = await actor(f); await start(f);
    for (let i = 0; i < 298; i++) assert.equal((await request(f.path + '/finish', { headers: who.headers })).status, 200, 'Lượt đọc thứ ' + (i + 1));
    for (const path of ['/start', '/broadcasts']) assert.equal((await request(f.path + path, { headers: who.headers })).status, 200);
    const limited = await fetch(harness.baseUrl() + f.path + '/race-ops/stats', { headers: who.headers });
    assert.equal(limited.status, 429); assert.match(limited.headers.get('retry-after'), /^\d+$/);
    assert.equal((await request(f.path + '/finish', { headers: other.headers })).status, 200);
    assert.equal((await finish(f, {}, who)).status, 201);
  });
});
