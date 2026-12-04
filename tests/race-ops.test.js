// P30 · Trạm dùng chung cho nhân sự; API thật với database trong bộ nhớ của harness.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');

process.env.JWT_SECRET = 'isolated-race-ops-secret';
const { app } = require('../src/backend/server');
const Event = require('../src/backend/models/Event');
const EventAccount = require('../src/backend/models/EventAccount');
const VolunteerApplication = require('../src/backend/models/VolunteerApplication');
const { createBackendHarness } = require('./helpers/backendHarness');
const harness = createBackendHarness({ app, dbName: 'runfurther_race_ops', monitorCommands: true });
const { createUser, request } = harness;
before(harness.start);
after(harness.stop);

let seq = 0;
const DAY = 86400000;
async function race() {
  const owner = await createUser();
  const event = await Event.create({ slug: 'tram-thu-' + (++seq), name: 'Giải thử trạm', createdBy: owner.id, status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + DAY), raceDate: new Date(Date.now() + 2 * DAY) },
    location: { city: 'Huế', venue: 'Công viên' } });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
  return { owner, event, admin: '/admin/events/' + event._id, staff: '/staff/events/' + event._id };
}
async function station(f, overrides = {}) {
  const response = await request(f.admin + '/stations', { as: f.owner, method: 'POST', body: { name: 'Trạm nước 2', km: 5, kind: 'WATER_STATION', ...overrides } });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.station;
}
function assign(f, body) {
  return request(f.admin + '/staff', { as: f.owner, method: 'POST', body: { employeeName: 'Nhân sự ' + (++seq), ...body } });
}
async function application(f, desiredRole = 'WATER_STATION') {
  return VolunteerApplication.create({ eventId: f.event._id, desiredRole,
    applicant: { fullName: 'Tình nguyện viên ' + (++seq), email: 'tram-' + seq + '@test.local', phone: '0900000000' } });
}

describe('Task 1 · Trạm của nhân sự', () => {
  it('chủ giải tạo trạm có tên, km, loại và chỉ lấy danh sách của giải mình', async () => {
    const f = await race(), other = await race();
    const water = await station(f, { name: '  Trạm nước 2  ' });
    const start = await station(f, { name: 'Vạch đích', km: 0, kind: 'TIMING' });
    await station(other);
    const listed = await request(f.admin + '/stations', { as: f.owner });
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    assert.deepEqual(listed.body.stations.map(item => item._id), [start._id, water._id]);
    assert.equal(water.name, 'Trạm nước 2');
    assert.equal(water.eventId, String(f.event._id));
    assert.equal(water.km, 5);
  });

  it('không tạo trạm khi tên trống, km sai hoặc loại không phải trạm đường chạy', async () => {
    const f = await race();
    for (const bad of [{ name: '' }, { name: ' '.repeat(3) }, { name: 'a'.repeat(151) }, { km: -1 }, { km: '5' }, { km: null }, { km: {} }, { kind: 'CHECKIN' }, { kind: 'EVENT_ADMIN' }]) {
      const response = await request(f.admin + '/stations', { as: f.owner, method: 'POST', body: { name: 'Trạm nước', km: 5, kind: 'WATER_STATION', ...bad } });
      assert.equal(response.status, 400, JSON.stringify(bad) + ': ' + JSON.stringify(response.body));
    }
    assert.equal(await mongoose.connection.collection('stations').countDocuments({ eventId: f.event._id }), 0);
  });

  it('chủ giải khác và Super Admin không tạo hay đọc trạm của giải', async () => {
    const f = await race(), stranger = await createUser(), superAdmin = await createUser({ role: 'SUPER_ADMIN' });
    for (const as of [stranger, superAdmin]) {
      for (const method of ['GET', 'POST']) {
        const response = await request(f.admin + '/stations', { as, method, ...(method === 'POST' ? { body: { name: 'Trạm', km: 5, kind: 'MEDICAL' } } : {}) });
        assert.equal(response.status, 403, JSON.stringify(response.body));
      }
    }
  });

  it('hai người tiếp nước dùng chung một trạm và tên/km lấy từ trạm đã chọn', async () => {
    const f = await race(), water = await station(f);
    const first = await assign(f, { accountType: 'WATER_STATION', stationId: water._id, locationName: 'Tên giả', km: 999 });
    const second = await assign(f, { accountType: 'WATER_STATION', stationId: water._id });
    for (const response of [first, second]) {
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.deepEqual(response.body.account.assignment, { stationId: water._id, locationName: water.name, km: 5 });
      assert.equal(response.body.account.station, undefined);
    }
  });

  it('nhân sự đường chạy phải chọn trạm khi tạo phân công mới', async () => {
    const f = await race();
    for (const accountType of ['CHECKPOINT', 'MARSHAL', 'TIMING', 'WATER_STATION', 'MEDICAL', 'VOLUNTEER']) {
      const user = accountType === 'MEDICAL' ? await createUser() : null;
      const response = await assign(f, { accountType, ...(user ? { email: user.email } : {}), locationName: 'Gõ tên chưa đủ' });
      assert.equal(response.status, 400, accountType + ': ' + JSON.stringify(response.body));
      assert.match(response.body.message, /trạm/i);
    }
  });

  it('Điểm danh, Phát kit và Quản lý nhân sự không bắt buộc có trạm', async () => {
    const f = await race();
    for (const accountType of ['CHECKIN', 'RACE_KIT', 'STAFF_MANAGER']) {
      const response = await assign(f, { accountType, locationName: '  Cổng A · 05:00  ' });
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(response.body.account.assignment.stationId, null);
      assert.equal(response.body.account.assignment.locationName, 'Cổng A · 05:00');
      assert.equal(response.body.account.assignment.km, undefined);
    }
  });

  it('không phân công trạm khác giải, sai loại, không tồn tại hoặc mã trạm sai', async () => {
    const f = await race(), other = await race();
    const foreign = await station(other), medical = await station(f, { kind: 'MEDICAL' });
    for (const stationId of [foreign._id, medical._id, new mongoose.Types.ObjectId().toString(), 'sai-ma', { $ne: null }]) {
      const response = await assign(f, { accountType: 'WATER_STATION', stationId });
      assert.equal(response.status, 400, JSON.stringify(stationId) + ': ' + JSON.stringify(response.body));
    }
    assert.equal(await EventAccount.countDocuments({ eventId: f.event._id, accountType: 'WATER_STATION' }), 0);
  });

  it('sửa phân công đổi được trạm; đổi vai trò sai loại hoặc xóa trạm đường chạy bị từ chối nguyên vẹn', async () => {
    const f = await race(), water = await station(f), next = await station(f, { name: 'Trạm nước 3', km: 10 });
    const created = await assign(f, { accountType: 'WATER_STATION', stationId: water._id });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const path = f.admin + '/staff/' + created.body.account._id;
    const moved = await request(path, { as: f.owner, method: 'PATCH', body: { stationId: next._id, locationName: 'Tên tự gõ', km: 999 } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual(moved.body.account.assignment, { stationId: next._id, locationName: next.name, km: 10 });
    for (const body of [{ accountType: 'MEDICAL' }, { stationId: null }, { stationId: 'sai-ma' }]) {
      const changed = await request(path, { as: f.owner, method: 'PATCH', body });
      assert.equal(changed.status, 400, JSON.stringify(changed.body));
    }
    const stored = await EventAccount.findById(created.body.account._id).lean();
    assert.equal(stored.accountType, 'WATER_STATION');
    assert.equal(String(stored.assignment.stationId), next._id);
    const gate = await request(path, { as: f.owner, method: 'PATCH', body: { accountType: 'CHECKIN', stationId: null, locationName: 'Cổng A' } });
    assert.equal(gate.status, 200, JSON.stringify(gate.body));
    assert.equal(gate.body.account.assignment.stationId, null);
    assert.equal(gate.body.account.assignment.km, undefined);
  });

  it('vẫn khóa quyền và đổi mã được cho phân công cũ chưa có trạm', async () => {
    const f = await race();
    const old = await EventAccount.create({ eventId: f.event._id, employeeName: 'Nhân sự cũ', accountType: 'WATER_STATION', loginCode: 'OLD' + (++seq), createdBy: f.owner.id, assignment: { locationName: 'Km 5 cũ' } });
    const response = await request(f.admin + '/staff/' + old._id, { as: f.owner, method: 'PATCH', body: { status: 'INACTIVE', rotateCode: true } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.account.status, 'INACTIVE');
    assert.notEqual(response.body.account.loginCode, old.loginCode);
  });

  it('quản lý nhân sự dùng mã để tạo/chọn trạm trong giải; Điểm danh và mã giải khác bị chặn', async () => {
    const f = await race(), other = await race();
    const manager = await assign(f, { accountType: 'STAFF_MANAGER' });
    const desk = await assign(f, { accountType: 'CHECKIN' });
    const headers = { 'x-login-code': manager.body.account.loginCode };
    const response = await request(f.staff + '/stations', { method: 'POST', headers, body: { name: 'Chốt km 8', km: 8, kind: 'MARSHAL' } });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const listed = await request(f.staff + '/stations', { headers });
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    assert.equal(listed.body.stations[0]._id, response.body.station._id);
    assert.equal((await request(other.staff + '/stations', { headers })).status, 401);
    assert.equal((await request(f.staff + '/stations', { headers: { 'x-login-code': desk.body.account.loginCode } })).status, 403);
  });

  it('chủ giải và quản lý duyệt tình nguyện viên vào cùng trạm như phân công trực tiếp', async () => {
    const f = await race(), water = await station(f), manager = await assign(f, { accountType: 'STAFF_MANAGER' });
    const direct = await assign(f, { accountType: 'WATER_STATION', stationId: water._id });
    assert.equal(direct.status, 201, JSON.stringify(direct.body));
    for (const viaManager of [false, true]) {
      const candidate = await application(f);
      const response = await request((viaManager ? f.staff : f.admin) + '/volunteers/' + candidate._id + '/review', {
        method: 'POST', ...(viaManager ? { headers: { 'x-login-code': manager.body.account.loginCode } } : { as: f.owner }),
        body: { status: 'APPROVED', stationId: water._id, locationName: 'Tên tự gõ', km: 99 },
      });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      const account = await EventAccount.findById(response.body.application.eventAccountId).lean();
      assert.deepEqual({ ...account.assignment, stationId: String(account.assignment.stationId) }, direct.body.account.assignment);
    }
  });

  it('duyệt đơn sai trạm không đổi trạng thái đơn hoặc tạo phân công', async () => {
    const f = await race(), medical = await station(f, { kind: 'MEDICAL' }), other = await race(), foreign = await station(other);
    for (const stationId of [undefined, medical._id, foreign._id]) {
      const candidate = await application(f);
      const response = await request(f.admin + '/volunteers/' + candidate._id + '/review', { as: f.owner, method: 'POST', body: { status: 'APPROVED', stationId } });
      assert.equal(response.status, 400, JSON.stringify(response.body));
      assert.equal((await VolunteerApplication.findById(candidate._id).lean()).status, 'PENDING');
      assert.equal(await EventAccount.countDocuments({ eventId: f.event._id, employeeName: candidate.applicant.fullName }), 0);
    }
  });
});

async function reportModel() {
  const Model = require('../src/backend/models/StationReport');
  await Model.init();
  return Model;
}
async function actor(f, role = 'WATER_STATION', sharedStation) {
  const { isStationRole } = require('../src/lib/stationKinds.cjs');
  const Station = require('../src/backend/models/Station');
  const place = isStationRole(role) ? sharedStation || await Station.create({ eventId: f.event._id, name: 'Trạm ' + (++seq), km: 5, kind: role }) : null;
  const user = role === 'MEDICAL' ? await createUser() : null;
  const account = await EventAccount.create({ eventId: f.event._id, userId: user?.id, employeeName: 'Người trực ' + (++seq), accountType: role, loginCode: 'PIN' + seq, createdBy: f.owner.id,
    assignment: place ? { stationId: place._id, locationName: place.name, km: place.km } : {} });
  return { account, headers: user ? { Authorization: 'Bearer ' + user.token } : { 'x-login-code': account.loginCode } };
}
function sendReport(f, who, overrides = {}) {
  return request(f.staff + '/reports', { method: 'POST', headers: who.headers, body: { clientId: randomUUID(), kind: 'NOTE', payload: { message: 'Đã nhận ca' }, ...overrides } });
}
async function completedRace(f, completedAt = new Date()) {
  await Event.collection.updateOne({ _id: f.event._id }, { $set: { status: 'COMPLETED', completedAt } });
}
describe('Task 3 · API báo cáo và quyền ngày đua', () => {
  it('gửi lại cùng UUID, kể cả đồng thời, nhận bản cũ và không tạo trùng', async () => {
    const f = await race(), who = await actor(f), clientId = randomUUID();
    const sent = await Promise.all(Array.from({ length: 4 }, () => sendReport(f, who, { clientId, kind: 'URGENT', severity: 'HIGH', status: 'CLOSED', accountId: f.owner.id })));
    assert.deepEqual(sent.map(item => item.status).sort(), [200, 200, 200, 201]);
    assert.equal(new Set(sent.map(item => item.body.report._id)).size, 1);
    const report = sent[0].body.report;
    assert.equal(report.accountId, String(who.account._id)); assert.equal(report.role, 'WATER_STATION');
    assert.equal(report.stationId, String(who.account.assignment.stationId)); assert.equal(report.status, 'OPEN');
    assert.equal(await (await reportModel()).countDocuments({ eventId: f.event._id, clientId }), 1);
  });
  it('mọi vai trò đường chạy gửi được; Điểm danh không đọc và nhân sự không vượt phạm vi giải', async () => {
    const f = await race(), other = await race();
    for (const role of ['CHECKPOINT', 'MARSHAL', 'TIMING', 'WATER_STATION', 'MEDICAL', 'VOLUNTEER']) {
      const who = await actor(f, role), response = await sendReport(f, who);
      assert.equal(response.status, 201, role + ': ' + JSON.stringify(response.body));
      assert.equal((await request(f.staff + '/reports', { headers: who.headers })).status, 403);
    }
    const desk = await actor(f, 'CHECKIN'), manager = await actor(f, 'STAFF_MANAGER');
    assert.equal((await request(f.staff + '/reports', { headers: desk.headers })).status, 403);
    assert.equal((await sendReport(f, desk)).status, 403);
    assert.equal((await request(other.staff + '/reports', { headers: manager.headers })).status, 401);
    assert.equal((await request(other.staff + '/reports', { as: f.owner })).status, 403);
    const superAdmin = await createUser({ role: 'SUPER_ADMIN' });
    assert.equal((await request(f.staff + '/reports', { as: superAdmin })).status, 403);
  });
  it('chỉ điều hành nhận/đóng báo cáo đúng giải; polling thấy cả thay đổi trạng thái cũ', async () => {
    const f = await race(), who = await actor(f), manager = await actor(f, 'STAFF_MANAGER'), other = await race();
    const sent = await sendReport(f, who);
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const id = sent.body.report._id;
    await (await reportModel()).collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - DAY), updatedAt: new Date(Date.now() - DAY) } });
    const since = new Date(Date.now() - 5000).toISOString();
    assert.equal((await request(f.staff + '/reports/' + id + '/ack', { method: 'POST', headers: who.headers })).status, 403);
    const ack = await request(f.staff + '/reports/' + id + '/ack', { method: 'POST', headers: manager.headers });
    assert.equal(ack.status, 200, JSON.stringify(ack.body));
    assert.equal(ack.body.report.status, 'ACKNOWLEDGED'); assert.equal(ack.body.report.acknowledgedBy, String(manager.account._id));
    assert.ok(ack.body.report.acknowledgedAt);
    const feed = await request(f.staff + '/reports?since=' + encodeURIComponent(since), { as: f.owner });
    assert.equal(feed.status, 200, JSON.stringify(feed.body)); assert.equal(feed.body.reports[0]._id, id);
    assert.equal((await request(other.staff + '/reports/' + id + '/close', { method: 'POST', as: other.owner })).status, 404);
    const closed = await request(f.staff + '/reports/' + id + '/close', { method: 'POST', as: f.owner });
    assert.equal(closed.status, 200); assert.equal(closed.body.report.status, 'CLOSED');
    const again = await request(f.staff + '/reports/' + id + '/ack', { method: 'POST', as: f.owner });
    assert.equal(again.status, 200); assert.equal(again.body.report.status, 'CLOSED');
    assert.equal((await request(f.staff + '/reports?since=khong-phai-ngay', { as: f.owner })).status, 400);
  });
  it('không nhận UUID/nội dung sai hoặc trạm giả; mã bị thu hồi không gửi tiếp được', async () => {
    const f = await race(), who = await actor(f);
    for (const bad of [{ clientId: null }, { clientId: 'sai' }, { kind: 'KHAC' }, { severity: 'CRITICAL' }, { payload: [] }, { stationId: new mongoose.Types.ObjectId().toString() }]) {
      assert.equal((await sendReport(f, who, bad)).status, 400, JSON.stringify(bad));
    }
    await EventAccount.updateOne({ _id: who.account._id }, { status: 'INACTIVE' });
    assert.equal((await sendReport(f, who)).status, 401);
    assert.equal(await (await reportModel()).countDocuments({ eventId: f.event._id }), 0);
  });
  it('B2 · báo cáo sai kiểu hoặc quá giới hạn bị từ chối trước khi lưu', async () => {
    const f = await race(), who = await actor(f);
    for (const payload of [{ reason: { text: 'Cần nước' } }, { message: 42 }, { reason: 'a'.repeat(90000) },
      { detail: { text: 'a'.repeat(2001) } }, { items: ['a'.repeat(2001)] }, { reason: 'ế'.repeat(1400) },
      { first: 'a'.repeat(2000), second: 'b'.repeat(2000), third: 'c'.repeat(2000) }, [], null, 'ghi chú']) {
      const response = await sendReport(f, who, { payload });
      assert.equal(response.status, 400, 'Payload không hợp lệ vẫn được lưu');
      assert.equal(response.body.code, 'RACE_OPS_INVALID');
    }
    assert.equal(await (await reportModel()).countDocuments({ eventId: f.event._id }), 0);
  });
  it('B2 · nhận nội dung trạm hợp lệ tới đúng 4096 byte và giới hạn cả chuỗi lồng nhau', async () => {
    const f = await race(), who = await actor(f);
    const boundary = { reason: 'a'.repeat(2000), message: 'b'.repeat(2000), extra: '' };
    boundary.extra = 'c'.repeat(4096 - Buffer.byteLength(JSON.stringify(boundary), 'utf8'));
    assert.equal(Buffer.byteLength(JSON.stringify(boundary), 'utf8'), 4096);
    for (const payload of [{ reason: 'Xe chốt cuối đã qua' }, { message: 'Đã nhận ca' },
      { detail: { km: 21, checked: true, notes: ['Cần thêm nước', null] } }, { reason: 'ế'.repeat(1300) }, boundary]) {
      const sent = await sendReport(f, who, { payload });
      assert.equal(sent.status, 201, JSON.stringify(sent.body)); assert.deepEqual(sent.body.report.payload, payload);
    }
    const tooLarge = await sendReport(f, who, { payload: { ...boundary, extra: boundary.extra + 'c' } });
    assert.equal(tooLarge.status, 400, 'Payload 4097 byte vẫn được lưu'); assert.equal(tooLarge.body.code, 'RACE_OPS_INVALID');
  });
  it('B2 · không lưu chuỗi báo cáo 90.000 ký tự', async () => {
    const f = await race(), who = await actor(f);
    const response = await sendReport(f, who, { payload: { reason: 'a'.repeat(90000) } });
    assert.equal(response.status, 400, 'Chuỗi 90.000 ký tự vẫn được lưu'); assert.equal(response.body.code, 'RACE_OPS_INVALID');
  });
  it('B4 · giữ giờ bấm báo cáo qua tạo, gửi lại, danh sách, nhận và đóng', async () => {
    const f = await race(), who = await actor(f), manager = await actor(f, 'STAFF_MANAGER');
    const occurredAt = new Date(Date.now() - 3600000).toISOString(), clientId = randomUUID();
    const sent = await sendReport(f, who, { occurredAt, clientId });
    assert.equal(sent.status, 201); assert.equal(sent.body.report.occurredAt, occurredAt, 'Phản hồi chưa giữ giờ bấm báo cáo');
    const id = sent.body.report._id;
    assert.equal((await (await reportModel()).findById(id).lean()).occurredAt.toISOString(), occurredAt);
    const replay = await sendReport(f, who, { occurredAt, clientId });
    assert.equal(replay.status, 200); assert.equal(replay.body.report.occurredAt, occurredAt);
    const feed = await request(f.staff + '/reports', { headers: manager.headers });
    assert.equal(feed.status, 200); assert.equal(feed.body.reports.find(row => row._id === id).occurredAt, occurredAt);
    for (const action of ['ack', 'close']) {
      const changed = await request(f.staff + '/reports/' + id + '/' + action, { method: 'POST', headers: manager.headers });
      assert.equal(changed.status, 200); assert.equal(changed.body.report.occurredAt, occurredAt);
    }
  });
  it('B4 · bỏ giờ bấm thì lưu đúng createdAt; báo cáo cũ thiếu trường vẫn trả giờ dự phòng', async () => {
    const f = await race(), who = await actor(f), clientId = randomUUID();
    const sent = await sendReport(f, who, { clientId }), report = sent.body.report;
    assert.equal(sent.status, 201); assert.equal(report.occurredAt, report.createdAt, 'Báo cáo chưa mặc định giờ bấm bằng giờ tạo');
    const Model = await reportModel(), stored = await Model.findById(report._id).lean();
    assert.equal(stored.occurredAt.toISOString(), report.createdAt);
    await Model.collection.updateOne({ _id: stored._id }, { $unset: { occurredAt: '' } });
    const replay = await sendReport(f, who, { clientId });
    assert.equal(replay.body.report.occurredAt, report.createdAt);
    const feed = await request(f.staff + '/reports', { as: f.owner });
    assert.equal(feed.body.reports.find(row => row._id === report._id).occurredAt, report.createdAt);
    for (const action of ['ack', 'close']) {
      const changed = await request(f.staff + '/reports/' + report._id + '/' + action, { method: 'POST', as: f.owner });
      assert.equal(changed.status, 200); assert.equal(changed.body.report.occurredAt, report.createdAt);
    }
  });
  it('B4 · chỉ nhận giờ báo cáo ISO có thật trong 72 giờ qua tới hai phút sắp tới', async () => {
    const f = await race(), who = await actor(f);
    for (const occurredAt of [null, 123, {}, 'khong-phai-ngay', '2026-02-30T00:00:00.000Z', '2026-12-03',
      new Date(Date.now() + 121000).toISOString(), new Date(Date.now() - 72 * 3600000 - 5000).toISOString()]) {
      const response = await sendReport(f, who, { occurredAt });
      assert.equal(response.status, 400, 'Giờ báo cáo không hợp lệ vẫn được nhận'); assert.equal(response.body.code, 'RACE_OPS_INVALID');
    }
    assert.equal(await (await reportModel()).countDocuments({ eventId: f.event._id }), 0);
    for (const occurredAt of [new Date(Date.now() + 119000).toISOString(), new Date(Date.now() - 72 * 3600000 + 5000).toISOString(), new Date().toISOString().replace('Z', '+00:00')]) {
      const response = await sendReport(f, who, { occurredAt });
      assert.equal(response.status, 201, JSON.stringify(response.body)); assert.equal(response.body.report.occurredAt, new Date(occurredAt).toISOString());
    }
  });
  it('B5 · báo cáo trả tên người nhận và đóng qua tạo, gửi lại và danh sách', async () => {
    const f = await race(), who = await actor(f), manager = await actor(f, 'STAFF_MANAGER'), clientId = randomUUID();
    const sent = await sendReport(f, who, { clientId }), report = sent.body.report;
    assert.equal(sent.status, 201); assert.equal(report.acknowledgedByName, null, 'Phản hồi thiếu tên người nhận báo cáo'); assert.equal(report.closedByName, null);
    const ack = await request(f.staff + '/reports/' + report._id + '/ack', { method: 'POST', headers: manager.headers });
    assert.equal(ack.status, 200); assert.equal(ack.body.report.acknowledgedByName, manager.account.employeeName); assert.equal(ack.body.report.closedByName, null);
    assert.equal(ack.body.report.acknowledgedBy, String(manager.account._id)); assert.ok(ack.body.report.acknowledgedAt);
    const closed = await request(f.staff + '/reports/' + report._id + '/close', { method: 'POST', as: f.owner });
    assert.equal(closed.status, 200); assert.equal(closed.body.report.acknowledgedByName, manager.account.employeeName); assert.equal(closed.body.report.closedByName, f.owner.fullName); assert.ok(closed.body.report.closedAt);
    const again = await request(f.staff + '/reports/' + report._id + '/ack', { method: 'POST', as: f.owner });
    assert.deepEqual(again.body.report, closed.body.report);
    const replay = await sendReport(f, who, { clientId });
    assert.equal(replay.status, 200); assert.deepEqual(replay.body.report, closed.body.report);
    const feed = await request(f.staff + '/reports', { as: f.owner });
    assert.deepEqual(feed.body.reports.find(row => row._id === report._id), closed.body.report);
    for (const value of [ack.body, closed.body, replay.body, feed.body]) {
      const json = JSON.stringify(value);
      assert.ok(!json.includes(f.owner.email)); assert.ok(!json.includes(manager.account.loginCode));
      assert.equal(Object.hasOwn(value.report || value.reports[0], 'email'), false); assert.equal(Object.hasOwn(value.report || value.reports[0], 'phone'), false);
    }
  });
  it('B5 · nhân sự gắn tài khoản cá nhân hiện fullName và không lộ thông tin liên hệ', async () => {
    const f = await race(), who = await actor(f), manager = await actor(f, 'STAFF_MANAGER'), user = await createUser({ fullName: 'Lê Điều Hành' });
    await EventAccount.updateOne({ _id: manager.account._id }, { userId: user.id });
    await require('../src/backend/models/User').collection.updateOne({ _id: new mongoose.Types.ObjectId(user.id) }, { $set: { phone: '0912345678' } });
    const sent = await sendReport(f, who), id = sent.body.report._id;
    for (const action of ['ack', 'close']) {
      const response = await request(f.staff + '/reports/' + id + '/' + action, { method: 'POST', as: user });
      assert.equal(response.status, 200); assert.equal(response.body.report[action === 'ack' ? 'acknowledgedByName' : 'closedByName'], user.fullName, 'Chưa hiện tên tài khoản cá nhân');
      assert.ok(!JSON.stringify(response.body).includes(user.email)); assert.ok(!JSON.stringify(response.body).includes('0912345678'));
    }
  });
  it('B5 · báo cáo không mất khi người xử lý bị xóa và không lấy tên người của giải khác', async () => {
    const f = await race(), other = await race(), who = await actor(f), manager = await actor(f, 'STAFF_MANAGER'), foreign = await actor(other, 'STAFF_MANAGER');
    const sent = await sendReport(f, who), id = sent.body.report._id;
    assert.equal((await request(f.staff + '/reports/' + id + '/ack', { method: 'POST', headers: manager.headers })).status, 200);
    await EventAccount.deleteOne({ _id: manager.account._id });
    let feed = await request(f.staff + '/reports', { as: f.owner });
    assert.equal(feed.status, 200); assert.equal(feed.body.reports[0].acknowledgedByName, null, 'Tên người nhận đã xóa chưa có giá trị dự phòng');
    await (await reportModel()).collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { acknowledgedBy: foreign.account._id, closedBy: new mongoose.Types.ObjectId() } });
    feed = await request(f.staff + '/reports', { as: f.owner });
    assert.equal(feed.body.reports[0].acknowledgedByName, null); assert.equal(feed.body.reports[0].closedByName, null);
    assert.ok(!JSON.stringify(feed.body).includes(foreign.account.employeeName));
  });
  it('UUID đã thuộc người trực khác không làm lộ bản ghi cũ', async () => {
    const f = await race(), first = await actor(f), second = await actor(f), clientId = randomUUID();
    assert.equal((await sendReport(f, first, { clientId })).status, 201);
    const response = await sendReport(f, second, { clientId });
    assert.equal(response.status, 409); assert.equal(response.body.report, undefined);
  });
  it('báo cáo đã lưu vẫn được xác nhận khi gửi lại sau khi đổi trạm phân công', async () => {
    const f = await race(), who = await actor(f), clientId = randomUUID(), stationId = String(who.account.assignment.stationId);
    const first = await sendReport(f, who, { clientId, stationId });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const next = await require('../src/backend/models/Station').create({ eventId: f.event._id, name: 'Trạm nước mới', km: 10, kind: 'WATER_STATION' });
    await EventAccount.updateOne({ _id: who.account._id }, { assignment: { stationId: next._id, locationName: next.name, km: next.km } });
    const replay = await sendReport(f, who, { clientId, stationId });
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(replay.body.report._id, first.body.report._id);
    assert.equal(replay.body.report.stationId, stationId);
  });
  it('ghi/nhận/đóng báo cáo chỉ đọc Event, không tạo nút thắt ghi chung của giải', async () => {
    const f = await race(), who = await actor(f), writes = [];
    const client = mongoose.connection.getClient();
    const observe = event => { if (['update', 'findAndModify'].some(key => event.command[key] === Event.collection.name)) writes.push(event.commandName); };
    client.on('commandStarted', observe);
    try {
      const sent = await sendReport(f, who); assert.equal(sent.status, 201, JSON.stringify(sent.body));
      for (const action of ['ack', 'close']) assert.equal((await request(f.staff + '/reports/' + sent.body.report._id + '/' + action, { method: 'POST', as: f.owner })).status, 200);
    } finally { client.off('commandStarted', observe); }
    assert.deepEqual(writes, []);
  });
  it('nhiều máy cùng IP gửi hơn trần cũ 300 vẫn được tính riêng theo tài khoản', async () => {
    const f = await race(), place = await station(f);
    for (let machine = 0; machine < 31; machine++) {
      const who = await actor(f, 'WATER_STATION', place);
      const sent = await Promise.all(Array.from({ length: 10 }, () => sendReport(f, who)));
      for (const response of sent) assert.equal(response.status, 201, JSON.stringify(response.body));
    }
    assert.equal(await (await reportModel()).countDocuments({ eventId: f.event._id }), 310);
  });
  it('một tài khoản gửi đủ 60 báo cáo mỗi phút; vượt trần có Retry-After và tài khoản khác vẫn gửi được', async () => {
    const f = await race(), first = await actor(f), second = await actor(f);
    for (let i = 0; i < 60; i++) assert.equal((await sendReport(f, first)).status, 201, 'Báo cáo thứ ' + (i + 1));
    const response = await fetch(harness.baseUrl() + f.staff + '/reports', { method: 'POST', headers: { ...first.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: randomUUID(), kind: 'NOTE' }) });
    assert.equal(response.status, 429); assert.match(response.headers.get('retry-after'), /^\d+$/);
    assert.equal((await sendReport(f, second)).status, 201);
  });
  it('server ghi completedAt một lần khi đóng giải và không nhận mốc do client gửi', async () => {
    const f = await race();
    await Event.updateOne({ _id: f.event._id }, { status: 'REGISTRATION_CLOSED', dateInfo: { registrationStart: new Date(Date.now() - 7 * DAY), registrationEnd: new Date(Date.now() - 2 * DAY), raceDate: new Date(Date.now() - DAY) } });
    const before = Date.now();
    const response = await request(f.admin, { as: f.owner, method: 'PATCH', body: { status: 'COMPLETED', completedAt: '2000-01-01' } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.ok(response.body.event.completedAt, 'Chưa có mốc hoàn tất do server ghi');
    const at = Date.parse(response.body.event.completedAt); assert.ok(at >= before && at <= Date.now());
    const again = await request(f.admin, { as: f.owner, method: 'PATCH', body: { name: 'Đổi tên sau giải', status: 'COMPLETED', completedAt: '2099-01-01' } });
    assert.equal(again.body.event.completedAt, response.body.event.completedAt);
  });
  it('72 giờ sau hoàn tất chỉ mở sửa giờ/đóng ca cho đúng vai trò; điểm danh và kit vẫn khóa', async () => {
    const f = await race(), timing = await actor(f, 'TIMING'), medical = await actor(f, 'MEDICAL'), water = await actor(f), manager = await actor(f, 'STAFF_MANAGER');
    await completedRace(f, new Date(Date.now() - DAY));
    for (const who of [timing, medical]) {
      assert.equal((await request(f.staff + '/login', { method: 'POST', body: { loginCode: who.account.loginCode } })).status, who.account.accountType === 'MEDICAL' ? 403 : 200);
      const session = await request(f.staff + '/session', { headers: who.headers });
      assert.equal(session.body.operational, false);
      assert.ok(session.body.raceOps, 'Session chưa có quyền ngày đua');
      assert.equal(session.body.raceOps.canEditFinish, who === timing);
      assert.equal(session.body.raceOps.canCloseMedical, who === medical);
      assert.equal((await sendReport(f, who)).status, 409);
    }
    for (const who of [water, manager]) assert.equal((await request(f.staff + '/login', { method: 'POST', body: { loginCode: who.account.loginCode } })).status, 409);
    const owner = await request(f.staff + '/session', { as: f.owner });
    assert.equal(owner.body.raceOps.canEditFinish, true); assert.equal(owner.body.raceOps.canCloseMedical, true);
    for (const operation of ['checkin', 'race-kit']) assert.equal((await request(f.staff + '/' + operation, { method: 'POST', as: f.owner, body: { bibNumber: '21K-001' } })).status, 409);
    await completedRace(f, new Date(Date.now() - 4 * DAY));
    assert.equal((await request(f.staff + '/login', { method: 'POST', body: { loginCode: timing.account.loginCode } })).status, 409);
    assert.equal((await request(f.staff + '/session', { as: f.owner })).body.raceOps.canEditFinish, false);
  });
  it('luật theo tác vụ từ chối hết 72 giờ, thiếu mốc, giải hủy/ẩn và mọi thao tác báo cáo sau hoàn tất', () => {
    const { canRaceOps } = require('../src/backend/services/raceOpsPolicy');
    const now = new Date(), completedAt = new Date(now - DAY);
    const event = { status: 'COMPLETED', completedAt };
    assert.equal(canRaceOps(event, 'TIMING', 'FINISH_EDIT', now), true);
    assert.equal(canRaceOps(event, 'MEDICAL', 'MEDICAL_CLOSE', now), true);
    for (const action of ['REPORT_CREATE', 'REPORT_READ', 'REPORT_MANAGE']) assert.equal(canRaceOps(event, 'EVENT_ADMIN', action, now), false);
    for (const bad of [{ status: 'COMPLETED' }, { ...event, completedAt: new Date(now - 3 * DAY) }, { ...event, completedAt: new Date(+now + DAY) }, { ...event, status: 'CANCELLED' }, { ...event, moderation: { state: 'HIDDEN' } }]) {
      assert.equal(canRaceOps(bad, 'EVENT_ADMIN', 'FINISH_EDIT', now), false);
    }
  });
  it('CORS cho web đọc Date và Retry-After; client giữ độ lệch, thời gian chờ và chi tiết lỗi', async () => {
    const f = await race(), who = await actor(f, 'STAFF_MANAGER');
    const origin = [...require('../src/backend/config/deployment').readHttpConfig().origins][0];
    const response = await fetch(harness.baseUrl() + f.staff + '/session', { headers: { ...who.headers, Origin: origin } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store', 'Đồng hồ thăm dò không được đọc lại phản hồi cache');
    const exposed = response.headers.get('access-control-expose-headers') || '';
    assert.match(exposed, /(^|,\s*)Date(\s*,|$)/i); assert.match(exposed, /Retry-After/i);
    const { staffResponseMetadata, staffResponseError } = await import('../src/lib/staffResponse.mjs');
    const fake = new Response('{}', { status: 429, headers: { Date: 'Thu, 03 Dec 2026 10:00:00 GMT', 'Retry-After': '5' } });
    const start = Date.parse('2026-12-03T09:59:58Z'), meta = staffResponseMetadata(fake, start, start + 200);
    assert.equal(meta.clockOffsetMs, 1900); assert.equal(meta.retryAfterMs, 5000);
    const error = staffResponseError(fake, { message: 'Chờ gửi', code: 'LIMIT', details: { retry: true } }, meta);
    assert.equal(error.status, 429); assert.equal(error.code, 'LIMIT'); assert.deepEqual(error.details, { retry: true }); assert.equal(error.retryAfterMs, 5000);
  });
  it('đọc tiếp hàng báo cáo không bỏ sót bản ghi cùng mili giây', async () => {
    const f = await race(), who = await actor(f), Model = await reportModel(), at = new Date(Date.now() - DAY);
    await Model.insertMany(Array.from({ length: 203 }, () => reportData({ eventId: f.event._id, accountId: who.account._id, stationId: who.account.assignment.stationId, createdAt: at, updatedAt: at })));
    const first = await request(f.staff + '/reports?since=' + encodeURIComponent(at.toISOString()), { as: f.owner });
    assert.equal(first.status, 200); assert.equal(first.body.reports.length, 200); assert.equal(first.body.hasMore, true);
    const second = await request(f.staff + '/reports?' + new URLSearchParams({ since: first.body.nextSince, afterId: first.body.nextId }), { as: f.owner });
    assert.equal(second.status, 200); assert.equal(second.body.reports.length, 3); assert.equal(second.body.hasMore, false);
    assert.equal(new Set([...first.body.reports, ...second.body.reports].map(item => item._id)).size, 203);
  });
});
function reportData(overrides = {}) {
  return { eventId: new mongoose.Types.ObjectId(), accountId: new mongoose.Types.ObjectId(), stationId: new mongoose.Types.ObjectId(),
    role: 'WATER_STATION', kind: 'NOTE', clientId: randomUUID(), payload: { message: 'Đã nhận ca' }, ...overrides };
}
describe('Task 2 · Lưu báo cáo trạm', () => {
  it('báo cáo hợp lệ giữ người ghi, trạm, nội dung và trạng thái mở ban đầu', async () => {
    const Model = await reportModel(), input = reportData();
    const report = await Model.create(input);
    assert.equal(String(report.accountId), String(input.accountId));
    assert.equal(String(report.stationId), String(input.stationId));
    assert.equal(report.status, 'OPEN'); assert.equal(report.severity, 'LOW');
    assert.equal(report.acknowledgedBy, null); assert.equal(report.acknowledgedAt, null);
    assert.deepEqual(report.payload, input.payload);
    assert.ok(report.createdAt instanceof Date); assert.ok(report.updatedAt instanceof Date);
  });
  it('không nhận báo cáo thiếu UUID, mã sai dạng hoặc thiếu giải/người ghi/trạm', async () => {
    const Model = await reportModel();
    for (const clientId of [undefined, null, '', 'khong-phai-uuid', '00000000-0000-0000-0000-000000000000']) {
      await assert.rejects(Model.create(reportData({ clientId })), error => Boolean(error.errors?.clientId));
    }
    for (const key of ['eventId', 'accountId', 'stationId']) {
      await assert.rejects(Model.create(reportData({ [key]: undefined })), error => Boolean(error.errors?.[key]));
    }
  });
  it('cùng UUID trong một giải chỉ có một báo cáo; giải khác được dùng lại mã đó', async () => {
    const Model = await reportModel(), input = reportData();
    await Model.create(input);
    await assert.rejects(Model.create({ ...input, clientId: input.clientId.toUpperCase() }), error => error.code === 11000);
    await Model.create({ ...input, eventId: new mongoose.Types.ObjectId() });
    assert.equal(await Model.countDocuments({ eventId: input.eventId, clientId: input.clientId }), 1);
  });
  it('chỉ nhận loại báo cáo, vai trò, mức độ và trạng thái đã quy định; nội dung phải là object', async () => {
    const Model = await reportModel();
    for (const [key, value] of [['kind', 'MEDICAL_CASE'], ['role', 'CHECKIN'], ['severity', 'CRITICAL'], ['status', 'DONE'], ['payload', 'ghi chú'], ['payload', []]]) {
      await assert.rejects(Model.create(reportData({ [key]: value })), error => Boolean(error.errors?.[key]));
    }
    for (const kind of ['URGENT', 'SUPPLY', 'INCIDENT', 'NOTE', 'DNF_PENDING', 'SWEEP']) await Model.create(reportData({ kind }));
  });
  it('B2 · model cũng chặn payload sai kiểu, chuỗi dài và JSON quá 4096 byte', async () => {
    const Model = await reportModel();
    for (const payload of [{ reason: {} }, { message: null }, { nested: ['a'.repeat(2001)] }, { reason: 'ế'.repeat(1400) }, null, new Date()]) {
      await assert.rejects(Model.create(reportData({ payload })), error => Boolean(error.errors?.payload), 'Model vẫn lưu payload không hợp lệ');
    }
  });
  it('lưu được BIB, mã vé và người/giờ đã nhận; có index cho hàng báo cáo đang mở', async () => {
    const Model = await reportModel(), acknowledgedBy = new mongoose.Types.ObjectId(), acknowledgedAt = new Date();
    const report = await Model.create(reportData({ bibNumber: ' 21k-001 ', registrationId: new mongoose.Types.ObjectId(), status: 'ACKNOWLEDGED', acknowledgedBy, acknowledgedAt }));
    assert.equal(report.bibNumber, '21K-001');
    assert.equal(String(report.acknowledgedBy), String(acknowledgedBy));
    assert.equal(report.acknowledgedAt.getTime(), acknowledgedAt.getTime());
    const indexes = await Model.collection.indexes();
    assert.ok(indexes.some(index => JSON.stringify(index.key) === JSON.stringify({ eventId: 1, status: 1, createdAt: 1 })));
  });
});

function broadcast(f, overrides = {}, who = f.owner) {
  return request(f.staff + '/broadcasts', { method: 'POST', ...(who.headers ? { headers: who.headers } : { as: who }),
    body: { clientId: randomUUID(), audience: 'ALL', message: 'Giữ liên lạc giữa các trạm', ...overrides } });
}
describe('Task 4 · Bảng tin điều hành', () => {
  it('gửi lại bảng tin sau mất phản hồi trả bản cũ, kể cả hai máy gửi đồng thời', async () => {
    const f = await race(), clientId = randomUUID();
    const sent = await Promise.all(Array.from({ length: 4 }, () => broadcast(f, { clientId, message: '  Chuẩn bị xuất phát  ', createdBy: 'nguoi-gia' })));
    assert.deepEqual(sent.map(item => item.status).sort(), [200, 200, 200, 201]);
    assert.equal(new Set(sent.map(item => item.body.broadcast._id)).size, 1);
    const value = sent[0].body.broadcast;
    assert.equal(value.message, 'Chuẩn bị xuất phát'); assert.equal(value.read, false);
    assert.equal(value.requestHash, undefined); assert.equal(value.readBy, undefined);
    const owner = await EventAccount.findOne({ eventId: f.event._id, accountType: 'EVENT_ADMIN' }).lean();
    assert.equal(value.createdBy, String(owner._id));
    assert.equal(await require('../src/backend/models/OpsBroadcast').countDocuments({ eventId: f.event._id, clientId }), 1);
  });
  it('cùng UUID nhưng đổi nội dung/đối tượng nhận thì 409; đảo thứ tự vai trò vẫn là lần gửi cũ', async () => {
    const f = await race(), clientId = randomUUID(), message = 'Kiểm tra liên lạc';
    const first = await broadcast(f, { clientId, audience: ['WATER_STATION', 'MEDICAL'], message });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const same = await broadcast(f, { clientId: clientId.toUpperCase(), audience: ['MEDICAL', 'WATER_STATION'], message: '  ' + message + '  ' });
    assert.equal(same.status, 200); assert.equal(same.body.broadcast._id, first.body.broadcast._id);
    for (const change of [{ message: 'Nội dung mới' }, { audience: 'ALL' }]) {
      const response = await broadcast(f, { clientId, message, audience: ['MEDICAL', 'WATER_STATION'], ...change });
      assert.equal(response.status, 409, JSON.stringify(response.body));
      assert.equal(response.body.broadcast, undefined);
    }
  });
  it('ALL tới mọi vai trò; danh sách vai trò chỉ tới đúng người được nhắm', async () => {
    const f = await race();
    for (const [message, audience] of [['Tất cả', 'ALL'], ['Y tế', ['MEDICAL']], ['Y tế và nước', ['MEDICAL', 'WATER_STATION']]]) assert.equal((await broadcast(f, { message, audience })).status, 201);
    for (const [role, expected] of [['MEDICAL', ['Tất cả', 'Y tế', 'Y tế và nước']], ['WATER_STATION', ['Tất cả', 'Y tế và nước']], ['TIMING', ['Tất cả']], ['CHECKIN', ['Tất cả']]]) {
      const who = await actor(f, role), response = await request(f.staff + '/broadcasts', { headers: who.headers });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.deepEqual(response.body.broadcasts.map(item => item.message).sort(), expected.sort());
    }
  });
  it('xem bảng tin không tự đánh dấu; bấm đã đọc lặp không trùng và chỉ đánh dấu đúng tài khoản', async () => {
    const f = await race(), first = await actor(f), second = await actor(f), sent = await broadcast(f);
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const id = sent.body.broadcast._id, Model = require('../src/backend/models/OpsBroadcast');
    let feed = await request(f.staff + '/broadcasts', { headers: first.headers });
    assert.equal(feed.body.broadcasts[0].read, false);
    assert.equal((await Model.findById(id).lean()).readBy.length, 0);
    for (let i = 0; i < 2; i++) {
      const read = await request(f.staff + '/broadcasts/' + id + '/read', { method: 'POST', headers: first.headers });
      assert.equal(read.status, 200); assert.equal(read.body.broadcast.read, true); assert.equal(read.body.broadcast.readBy, undefined);
    }
    assert.equal((await Model.findById(id).lean()).readBy.length, 1);
    assert.equal((await request(f.staff + '/broadcasts', { headers: first.headers })).body.broadcasts[0].read, true);
    assert.equal((await request(f.staff + '/broadcasts', { headers: second.headers })).body.broadcasts[0].read, false);
  });
  it('chỉ điều hành tạo bảng tin; quản lý dùng PIN được tạo nhưng không vượt giải/đối tượng nhận', async () => {
    const f = await race(), other = await race(), manager = await actor(f, 'STAFF_MANAGER'), water = await actor(f), medical = await actor(f, 'MEDICAL');
    assert.equal((await broadcast(f, {}, water)).status, 403);
    const sent = await broadcast(f, { audience: ['MEDICAL'] }, manager);
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const id = sent.body.broadcast._id;
    assert.equal((await request(f.staff + '/broadcasts/' + id + '/read', { method: 'POST', headers: water.headers })).status, 404);
    assert.equal((await request(f.staff + '/broadcasts/' + id + '/read', { method: 'POST', headers: medical.headers })).status, 200);
    assert.equal((await request(other.staff + '/broadcasts', { headers: manager.headers })).status, 401);
    assert.equal((await request(other.staff + '/broadcasts/' + id + '/read', { method: 'POST', as: other.owner })).status, 404);
    assert.equal((await broadcast(other, {}, f.owner)).status, 403);
    const superAdmin = await createUser({ role: 'SUPER_ADMIN' });
    assert.equal((await broadcast(f, {}, superAdmin)).status, 403);
  });
  it('không nhận bảng tin thiếu UUID, nội dung trống/quá dài hoặc đối tượng nhận sai', async () => {
    const f = await race();
    for (const bad of [{ clientId: undefined }, { clientId: 'sai' }, { message: '' }, { message: 123 }, { message: 'a'.repeat(2001) }, { audience: null }, { audience: [] }, { audience: ['KHONG_CO'] }, { audience: 'MEDICAL' }]) {
      const response = await broadcast(f, bad);
      assert.equal(response.status, 400, JSON.stringify(bad) + ': ' + JSON.stringify(response.body));
    }
    assert.equal(await mongoose.connection.collection('opsbroadcasts').countDocuments({ eventId: f.event._id }), 0);
  });
  it('không trả bảng tin cũ của người tạo khác khi họ vô tình dùng cùng UUID; UUID vẫn tách theo giải', async () => {
    const f = await race(), other = await race(), manager = await actor(f, 'STAFF_MANAGER'), clientId = randomUUID();
    assert.equal((await broadcast(f, { clientId })).status, 201);
    const conflict = await broadcast(f, { clientId }, manager);
    assert.equal(conflict.status, 409); assert.equal(conflict.body.broadcast, undefined);
    assert.equal((await broadcast(other, { clientId })).status, 201);
  });
  it('giải hủy/hoàn tất/bị ẩn không mở thêm bảng tin; mã đã thu hồi không xem được', async () => {
    const f = await race(), who = await actor(f);
    for (const status of ['CANCELLED', 'COMPLETED', 'DRAFT']) {
      await Event.updateOne({ _id: f.event._id }, { status });
      assert.equal((await broadcast(f)).status, 409);
    }
    await Event.updateOne({ _id: f.event._id }, { status: 'REGISTRATION_OPEN', 'moderation.state': 'HIDDEN' });
    assert.equal((await broadcast(f)).status, 409);
    await Event.updateOne({ _id: f.event._id }, { 'moderation.state': 'ACTIVE' });
    await EventAccount.updateOne({ _id: who.account._id }, { status: 'INACTIVE' });
    assert.equal((await request(f.staff + '/broadcasts', { headers: who.headers })).status, 401);
  });
});
