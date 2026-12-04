// P30 · Phần backend của Phòng điều hành, không phụ thuộc trang/CSS do luồng B sở hữu.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
process.env.JWT_SECRET = 'isolated-race-ops-stats-secret';
const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Registration = require('../src/backend/models/Registration');
const StationReport = require('../src/backend/models/StationReport');
const { createBackendHarness } = require('./helpers/backendHarness');
const harness = createBackendHarness({ app, dbName: 'runfurther_race_ops_stats', monitorCommands: true });
const { request, createUser } = harness;
before(harness.start); after(harness.stop);
const HOUR = 3600000;
let seq = 0;
async function race() {
  const owner = await createUser();
  const event = await Event.create({ slug: 'thong-ke-' + (++seq), name: 'Giải thử điều hành', createdBy: owner.id, status: 'REGISTRATION_CLOSED',
    dateInfo: { registrationStart: '2026-01-01', registrationEnd: '2026-01-02', raceDate: '2026-01-03' }, location: { city: 'Huế', venue: 'Vạch đích' } });
  const account = await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
  const category = await EventCategory.create({ eventId: event._id, code: '21K', name: '21K', distance: 21, quotaTotal: 100, rules: { cutOffTimeMinutes: 240 } });
  return { owner, event, account, category, path: '/staff/events/' + event._id, startedAt: new Date(Date.now() - 2 * HOUR).toISOString() };
}
async function actor(f, role) {
  const account = await EventAccount.create({ eventId: f.event._id, employeeName: 'Người trực ' + (++seq), accountType: role, loginCode: 'STATS' + seq, createdBy: f.owner.id });
  return { account, headers: { 'x-login-code': account.loginCode } };
}
const auth = who => who.headers ? { headers: who.headers } : { as: who };
function ticket(f, change = {}) {
  return Registration.create({ userId: f.owner.id, eventId: f.event._id, categoryId: f.category._id, bibNumber: '21K-' + (++seq), qrToken: 'qr-stats-' + seq,
    runnerProfile: { fullName: 'Người chạy ' + seq, email: f.owner.email, phone: '0900000000' }, payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 },
    logistics: { hasCheckedIn: true, wave: 'B' }, ...change });
}
function report(f, reg, change = {}) {
  return StationReport.create({ eventId: f.event._id, accountId: f.account._id, stationId: new mongoose.Types.ObjectId(), role: 'WATER_STATION', kind: 'DNF_PENDING',
    bibNumber: reg.bibNumber, registrationId: reg._id, clientId: randomUUID(), ...change });
}
function start(f, wave = 'B') {
  return request(f.path + '/start', { method: 'POST', as: f.owner, body: { categoryId: String(f.category._id), wave, startedAt: f.startedAt, clientId: randomUUID() } });
}
function finish(f, reg, change = {}) {
  return request(f.path + '/finish', { method: 'POST', as: f.owner, body: { bibNumber: reg?.bibNumber ?? null, categoryId: String(f.category._id), wave: 'B',
    tappedAt: new Date(Date.parse(f.startedAt) + HOUR).toISOString(), clientId: randomUUID(), ...change } });
}
function stats(f, who = f.owner, query = '') { return request(f.path + '/race-ops/stats' + query, auth(who)); }
function confirm(f, entry, body = { clientId: randomUUID() }, who = f.owner) {
  return request(f.path + '/reports/' + entry._id + '/confirm-dnf', { method: 'POST', ...auth(who), body });
}

describe('Task 9 backend · Thống kê ngày đua', () => {
  it('ước tính còn trên đường theo vé duy nhất, súng/đợt, loại DNS và khử trùng DNF chờ duyệt', async () => {
    const f = await race(); assert.equal((await start(f)).status, 201);
    await ticket(f);
    const finished = await ticket(f); assert.equal((await finish(f, finished)).status, 201);
    const dnf = await ticket(f, { finishResult: { status: 'DNF' } });
    const dns = await ticket(f, { finishResult: { status: 'DNS' } });
    const pending = await ticket(f); await report(f, pending); await report(f, pending, { status: 'ACKNOWLEDGED' });
    await report(f, finished); await report(f, dnf); await report(f, dns, { status: 'CLOSED' });
    await ticket(f, { logistics: { hasCheckedIn: false, wave: 'B' } });
    const invalid = await ticket(f, { status: 'CANCELLED' }); await report(f, invalid);
    await ticket(f, { finishResult: { chipTime: '1:10:00' } });
    await ticket(f, { logistics: { hasCheckedIn: true, wave: 'C' } });
    await ticket(f, { status: 'CHECKED_IN', logistics: {} });
    const response = await stats(f);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.estimated, true); assert.equal(response.body.label, 'ước tính'); assert.equal(response.body.startedBasis, 'CHECKED_IN_WITH_START_GUN');
    assert.ok(Number.isFinite(Date.parse(response.body.asOf)));
    const row = response.body.categories[0];
    assert.deepEqual({ ...row, waves: undefined }, { categoryId: String(f.category._id), name: '21K', distance: 21, cutOffTimeMinutes: 240,
      checkedIn: 8, started: 5, finished: 2, dnf: 1, dq: 0, dnfPending: 1, onCourse: 2, waves: undefined });
    assert.deepEqual(row.waves.find(item => item.wave === 'B'), { wave: 'B', checkedIn: 6, started: 5, finished: 2, dnf: 1, dq: 0, dnfPending: 1, onCourse: 2 });
    assert.equal(row.waves.find(item => item.wave === 'C').started, 0); assert.equal(row.waves.find(item => item.wave === '').checkedIn, 1);
    for (const key of ['checkedIn', 'started', 'finished', 'dnf', 'dnfPending', 'onCourse']) assert.equal(row[key], row.waves.reduce((sum, wave) => sum + wave[key], 0), key);
  });
  it('súng chung áp dụng mọi đợt; log chưa BIB chỉ tăng unassigned, hoàn tác không còn đếm và số âm được chặn', async () => {
    const f = await race(); assert.equal((await start(f, '')).status, 201);
    await ticket(f); await ticket(f, { logistics: { hasCheckedIn: true } });
    const unassigned = await finish(f); assert.equal(unassigned.status, 201);
    let response = await stats(f); assert.equal(response.body.categories[0].started, 2); assert.equal(response.body.categories[0].finished, 0); assert.equal(response.body.unassignedFinishCount, 1);
    const log = unassigned.body.finishLog;
    assert.equal((await request(f.path + '/finish/' + log._id + '/undo', { method: 'POST', as: f.owner, body: { clientId: randomUUID(), expectedRevision: log.revision } })).status, 200);
    response = await stats(f); assert.equal(response.body.unassignedFinishCount, 0);
    const noGun = await race(); await ticket(noGun, { finishResult: { gunTime: '1:00:00' } });
    response = await stats(noGun); assert.equal(response.body.categories[0].finished, 1); assert.equal(response.body.categories[0].started, 0); assert.equal(response.body.categories[0].onCourse, 0);
  });
  it('chỉ T/O đọc được, không nhận query; T còn đọc trong 72 giờ, quyền đọc không mở duyệt DNF', async () => {
    const f = await race(), timing = await actor(f, 'TIMING'), manager = await actor(f, 'STAFF_MANAGER'), water = await actor(f, 'WATER_STATION'), other = await race();
    for (const who of [f.owner, timing, manager]) assert.equal((await stats(f, who)).status, 200);
    assert.equal((await stats(f, water)).status, 403); assert.equal((await stats(other, timing)).status, 401); assert.equal((await stats(f, other.owner)).status, 403);
    assert.equal((await stats(f, await createUser({ role: 'SUPER_ADMIN' }))).status, 403);
    const query = await stats(f, f.owner, '?categoryId=' + f.category._id); assert.equal(query.status, 400); assert.equal(query.body.code, 'INVALID_QUERY');
    assert.equal((await request(f.path + '/session', { as: f.owner })).body.raceOps.canConfirmDnf, true);
    assert.equal((await request(f.path + '/session', { headers: timing.headers })).body.raceOps.canConfirmDnf, false);
    await Event.updateOne({ _id: f.event._id }, { status: 'COMPLETED', completedAt: new Date(Date.now() - HOUR) });
    assert.equal((await stats(f, timing)).status, 200); assert.equal((await stats(f)).status, 200); assert.equal((await stats(f, manager)).status, 409);
    assert.equal((await request(f.path + '/session', { as: f.owner })).body.raceOps.canConfirmDnf, false);
    await Event.updateOne({ _id: f.event._id }, { completedAt: new Date(Date.now() - 72 * HOUR) });
    assert.equal((await stats(f, timing)).status, 409);
  });
});

describe('Task 9 backend · Chủ giải xác nhận DNF', () => {
  it('transaction ghi DNF và đóng mọi báo cáo chờ của cùng người, ack/close thông thường không tự ghi kết quả', async () => {
    const f = await race(), reg = await ticket(f), first = await report(f, reg), second = await report(f, reg, { status: 'ACKNOWLEDGED', registrationId: undefined });
    const note = await report(f, reg, { kind: 'NOTE' });
    const other = await race(), foreign = await report(other, reg);
    const ordinary = await report(f, reg);
    for (const action of ['ack', 'close']) assert.equal((await request(f.path + '/reports/' + ordinary._id + '/' + action, { method: 'POST', as: f.owner })).status, 200);
    assert.equal((await Registration.findById(reg._id).lean()).finishResult, null);
    const clientId = randomUUID(), response = await confirm(f, first, { clientId });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.finishResult, { status: 'DNF' }); assert.equal(response.body.reportStatus, 'CLOSED');
    assert.deepEqual({ ...response.body.confirmation, confirmedAt: undefined }, { reportId: String(first._id), registrationId: String(reg._id), confirmedBy: String(f.account._id), clientId, confirmedAt: undefined });
    assert.ok(Number.isFinite(Date.parse(response.body.confirmation.confirmedAt)));
    for (const entry of [first, second]) assert.equal((await StationReport.findById(entry._id).lean()).status, 'CLOSED');
    for (const entry of [note, foreign]) assert.equal((await StationReport.findById(entry._id).lean()).status, 'OPEN');
    assert.deepEqual((await Registration.findById(reg._id).lean()).finishResult, { status: 'DNF' });
    const snapshot = await stats(f); assert.equal(snapshot.body.categories[0].dnf, 1); assert.equal(snapshot.body.categories[0].dnfPending, 0);
  });
  it('cùng UUID đồng thời hoặc gửi lại sau mất phản hồi trả đúng biên nhận, đổi báo cáo/người tạo nhận 409', async () => {
    const f = await race(), reg = await ticket(f), entry = await report(f, reg), another = await report(f, reg), clientId = randomUUID();
    const sent = await Promise.all(Array.from({ length: 3 }, () => confirm(f, entry, { clientId })));
    sent.forEach(item => { assert.equal(item.status, 200, JSON.stringify(item.body)); assert.deepEqual(item.body, sent[0].body); });
    const replay = await confirm(f, entry, { clientId: clientId.toUpperCase() }); assert.deepEqual(replay.body, sent[0].body);
    let conflict = await confirm(f, another, { clientId }); assert.equal(conflict.status, 409); assert.equal(conflict.body.code, 'CLIENT_ID_CONFLICT');
    await EventAccount.updateOne({ _id: f.account._id }, { status: 'INACTIVE' });
    await EventAccount.create({ eventId: f.event._id, userId: f.owner.id, employeeName: 'Chủ giải phân công lại', accountType: 'EVENT_ADMIN', loginCode: 'OWNER-NEW' + (++seq), createdBy: f.owner.id });
    conflict = await confirm(f, entry, { clientId }); assert.equal(conflict.status, 409); assert.equal(conflict.body.code, 'CLIENT_ID_CONFLICT');
  });
  it('chỉ chủ giải dùng Bearer lúc vận hành mới được duyệt; manager/timing, Super Admin, PIN chủ giải đều bị chặn', async () => {
    const f = await race(), reg = await ticket(f), entry = await report(f, reg), manager = await actor(f, 'STAFF_MANAGER'), timing = await actor(f, 'TIMING');
    for (const who of [manager, timing, { headers: { 'x-login-code': f.account.loginCode } }, await createUser({ role: 'SUPER_ADMIN' })]) assert.equal((await confirm(f, entry, undefined, who)).status, 403);
    for (const status of ['COMPLETED', 'CANCELLED', 'DRAFT']) {
      await Event.updateOne({ _id: f.event._id }, { status, completedAt: new Date() });
      const response = await confirm(f, entry); assert.equal(response.status, 409); assert.equal(response.body.code, 'RACE_OPS_CLOSED');
    }
    assert.equal((await StationReport.findById(entry._id).lean()).status, 'OPEN');
  });
  it('báo cáo/UUID sai dạng, sai loại/đã đóng, BIB mất hoặc BIB và vé không cùng giải không được duyệt', async () => {
    const f = await race(), reg = await ticket(f), valid = await report(f, reg), other = await race(), foreignReg = await ticket(other);
    for (const body of [{}, { clientId: 123 }, { clientId: 'sai' }]) assert.equal((await confirm(f, valid, body)).status, 400);
    assert.equal((await confirm(f, { _id: 'sai' })).status, 400);
    const missing = await confirm(f, { _id: new mongoose.Types.ObjectId() }); assert.equal(missing.status, 404); assert.equal(missing.body.code, 'REPORT_NOT_FOUND');
    for (const change of [{ kind: 'NOTE' }, { status: 'CLOSED' }]) {
      const entry = await report(f, reg, change), response = await confirm(f, entry); assert.equal(response.status, 409); assert.equal(response.body.code, 'DNF_REPORT_INVALID');
    }
    for (const change of [{ bibNumber: 'KHONG-CO', registrationId: undefined }, { registrationId: foreignReg._id }, { bibNumber: foreignReg.bibNumber }]) {
      const entry = await report(f, reg, change), response = await confirm(f, entry); assert.equal(response.status, 404); assert.equal(response.body.code, 'BIB_NOT_FOUND');
    }
    assert.equal((await Registration.findById(reg._id).lean()).finishResult, null);
  });
  it('FINISHED kể cả dữ liệu chip/gun cũ chặn DNF; DNS trả RESULT_CHANGED, không đóng báo cáo', async () => {
    const f = await race();
    for (const [finishResult, code] of [[{ status: 'FINISHED', gunTime: '1:00:00' }, 'FINISH_EXISTS'], [{ chipTime: '1:00:00' }, 'FINISH_EXISTS'], [{ gunTime: '1:00:00' }, 'FINISH_EXISTS'], [{ status: 'DNS' }, 'RESULT_CHANGED']]) {
      const reg = await ticket(f, { finishResult }), entry = await report(f, reg), response = await confirm(f, entry);
      assert.equal(response.status, 409); assert.equal(response.body.code, code); assert.equal((await StationReport.findById(entry._id).lean()).status, 'OPEN');
      assert.deepEqual((await Registration.findById(reg._id).lean()).finishResult, finishResult);
    }
  });
  it('hai báo cáo DNF của cùng người duyệt đồng thời chỉ một lần ghi, ghi đích đồng thời không làm mất FINISHED', async () => {
    const f = await race(), reg = await ticket(f), one = await report(f, reg), two = await report(f, reg);
    const sent = await Promise.all([confirm(f, one), confirm(f, two)]);
    assert.deepEqual(sent.map(item => item.status).sort(), [200, 409]);
    assert.equal((await StationReport.findById(one._id).lean()).status, 'CLOSED'); assert.equal((await StationReport.findById(two._id).lean()).status, 'CLOSED');
    const g = await race(), runner = await ticket(g), entry = await report(g, runner); await start(g);
    const [dnf, finished] = await Promise.all([confirm(g, entry), finish(g, runner)]);
    assert.equal([dnf, finished].filter(item => item.status === 409).length, 1);
    assert.ok([200, 409].includes(dnf.status)); assert.ok([201, 409].includes(finished.status));
    assert.equal((await Registration.findById(runner._id).lean()).finishResult.status, finished.status === 201 ? 'FINISHED' : 'DNF');
    if (finished.status === 201) { assert.equal(dnf.body.code, 'FINISH_EXISTS'); assert.equal((await StationReport.findById(entry._id).lean()).status, 'OPEN'); }
  });
  it('kết quả đổi trong khi duyệt trả RESULT_CHANGED, transaction thử lại không ghi đè thay đổi đó', async t => {
    for (const finishResult of [{ status: 'DNS' }, null]) {
      const f = await race(), reg = await ticket(f), entry = await report(f, reg);
      const original = Registration.findOneAndUpdate; let injected = false;
      const mock = t.mock.method(Registration, 'findOneAndUpdate', function (...args) {
        const query = original.apply(this, args);
        if (!injected && args[1]?.$set?.finishResult?.status === 'DNF') {
          const exec = query.exec.bind(query);
          query.exec = async () => {
            injected = true;
            await Registration.updateOne({ _id: reg._id }, { $set: { finishResult }, $inc: { finishRevision: 1 } });
            return exec();
          };
        }
        return query;
      });
      try {
        const response = await confirm(f, entry);
        assert.equal(injected, true); assert.equal(response.status, 409, JSON.stringify(response.body)); assert.equal(response.body.code, 'RESULT_CHANGED');
        assert.deepEqual((await Registration.findById(reg._id).lean()).finishResult, finishResult); assert.equal((await StationReport.findById(entry._id).lean()).status, 'OPEN');
      } finally { mock.mock.restore(); }
    }
  });
  it('thống kê và xác nhận DNF không ghi document Event', async () => {
    const f = await race(), reg = await ticket(f), entry = await report(f, reg), writes = [], client = mongoose.connection.getClient();
    const observe = ({ command }) => { if (command.update === Event.collection.name || command.findAndModify === Event.collection.name) writes.push(command); };
    client.on('commandStarted', observe);
    try { assert.equal((await stats(f)).status, 200); assert.equal((await confirm(f, entry)).status, 200); } finally { client.off('commandStarted', observe); }
    assert.deepEqual(writes, []);
  });
});
