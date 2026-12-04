const { it, before, after } = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = 'thu-dieu-phoi';
const { app } = require('../src/backend/server');
const { createBackendHarness } = require('./helpers/backendHarness');
const harness = createBackendHarness({ app, dbName: 'runfurther_marshal' });
const { request, createUser } = harness;
const { race, actor, report } = require('./helpers/raceStationFixtures').fixtures(harness);
before(harness.start); after(harness.stop);

it('S1 · báo cần y tế tự xóa cùng thời hạn y tế của giải, báo thường không có TTL', async () => {
  const f = await race(), who = await actor(f, 'MARSHAL'), Report = require('../src/backend/models/StationReport');
  const policy = await request(f.path + '/medical/retention', { method: 'PUT', as: f.owner, body: { days: 45 } }); assert.equal(policy.status, 200);
  const command = require('../src/lib/staffMarshal.cjs').marshalReport('MEDICAL', 'Km 7', 'tiền sử động kinh');
  const medical = await report(f, who, command), normal = await report(f, who, { kind: 'INCIDENT', payload: { reason: 'Vật cản' } });
  assert.equal(medical.status, 201); assert.equal(medical.body.report.purgeAt, policy.body.purgeAt, 'Báo y tế phải có hạn tự xóa của giải');
  assert.equal(normal.body.report.purgeAt, undefined);
  await Report.init();
  const ttl = (await Report.collection.indexes()).find(row => row.key.purgeAt === 1);
  assert.equal(ttl?.expireAfterSeconds, 0); assert.deepEqual(ttl.partialFilterExpression, { purgeAt: { $exists: true } });
  const changed = await request(f.path + '/medical/retention', { method: 'PUT', as: f.owner, body: { days: 30 } });
  assert.equal((await Report.findById(medical.body.report._id).lean()).purgeAt.toISOString(), changed.body.purgeAt);
  assert.equal((await Report.findById(normal.body.report._id).lean()).purgeAt, undefined);
});

it('S1 · gửi thành công xóa ghi chú y tế khỏi localStorage, hàng đợi và biên nhận dùng chung', async () => {
  const { createStaffQueue } = await import('../src/lib/staffQueue.mjs');
  const values = new Map(), sent = [], body = require('../src/lib/staffMarshal.cjs').marshalReport('MEDICAL', 'Km 7', 'tiền sử động kinh');
  const q = createStaffQueue({ eventId: 'e'.repeat(24), accountId: 'a'.repeat(24),
    storage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    request: async () => ({ report: { ...body, occurredAt: '2026-12-04T00:00:00.000Z' } }), onSent: (...args) => sent.push(args) });
  await q.enqueue('/reports', body); await q.drain();
  assert.equal(q.items().length, 0); assert.doesNotMatch(JSON.stringify([...values.values()]), /tiền sử động kinh/);
  assert.doesNotMatch(JSON.stringify(sent), /tiền sử động kinh/, 'Biên nhận sau gửi không được giữ ghi chú sức khỏe');
  assert.equal(sent[0][0].report.payload.location, 'Km 7'); assert.equal(sent[0][0].report.payload.incidentType, 'MEDICAL');
});

it('S1 · Điều phối hướng dẫn chỉ ghi vị trí và tình trạng nhìn thấy, không ghi bệnh sử', () => {
  const text = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/components/staff/MarshalStation.jsx'), 'utf8');
  assert.ok(text.includes('Ghi vị trí và tình trạng nhìn thấy. Không ghi bệnh sử.'), 'Thiếu hướng dẫn ghi chú khi báo y tế');
});

it('S4 · báo cáo chỉ nhận payload tối đa ba tầng kể cả mảng, chặn lồng sâu dù dưới 4096 byte', async () => {
  const f = await race(), who = await actor(f, 'MARSHAL');
  let deep = { value: 'Vị trí' }; for (let i = 0; i < 49; i++) deep = { child: deep };
  assert.ok(Buffer.byteLength(JSON.stringify(deep)) <= 4096);
  for (const payload of [deep, { first: { second: { fourth: {} } } }, { first: [{ third: {} }] }]) {
    const response = await report(f, who, { kind: 'INCIDENT', payload });
    assert.equal(response.status, 400, 'Không nhận payload quá ba tầng'); assert.equal(response.body.code, 'RACE_OPS_INVALID');
  }
  const allowed = await report(f, who, { kind: 'INCIDENT', payload: { first: { third: { value: 'Vị trí' } } } });
  assert.equal(allowed.status, 201, JSON.stringify(allowed.body));
});

it('năm nút sự cố giữ đúng vị trí; cần y tế là báo khẩn cho mọi máy Y tế và điều hành', async () => {
  const marshal = await import('../src/lib/staffMarshal.cjs').catch(() => ({}));
  assert.equal(typeof marshal.marshalReport, 'function', 'Chưa có lệnh sự cố Điều phối theo vị trí');
  const f = await race(), who = await actor(f, 'MARSHAL'), medic = await actor(f, 'MEDICAL', { user: await createUser() });
  for (const type of ['MEDICAL', 'OBSTACLE', 'DIRECTION', 'CROWD', 'OTHER']) {
    const command = marshal.marshalReport(type, '  Cổng phía đông  ', '  Ghi chú tại chỗ  ');
    assert.equal(command.payload.location, 'Cổng phía đông');
    const response = await report(f, who, command);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.report.kind, type === 'MEDICAL' ? 'URGENT' : 'INCIDENT');
  }
  const health = await request(f.path + '/health-alerts', medic.auth);
  assert.equal(health.status, 200); assert.equal(health.body.reports.length, 1);
  assert.equal(health.body.reports[0].payload.location, 'Cổng phía đông');
  assert.equal((await request(f.path + '/reports', { as: f.owner })).body.reports.length, 5);
});

it('không nhận loại sự cố lạ, vị trí sai hoặc vai trò khác giả lệnh Điều phối', async () => {
  const f = await race(), marshal = await actor(f, 'MARSHAL'), water = await actor(f);
  for (const payload of [{ incidentType: 'BAD', location: 'Cổng A' }, { incidentType: 'CROWD', location: 'a'.repeat(151) }, { incidentType: 'CROWD', location: {} }, { incidentType: 'MEDICAL', location: 'Cổng A' }]) {
    const response = await report(f, marshal, { kind: 'INCIDENT', payload });
    assert.equal(response.status, 400, JSON.stringify(response.body));
  }
  assert.equal((await report(f, water, { kind: 'INCIDENT', payload: { incidentType: 'CROWD', location: 'Cổng A' } })).status, 403);
});

it('Điều phối chỉ mở màn của mình khi còn quyền báo cáo, luôn giữ lối về phân công cho Y tế và Kiểm soát', async () => {
  const { staffDestination } = await import('../src/lib/staffNavigation.mjs');
  const session = role => ({ staff: { accountType: role }, raceOps: { canCreateReport: true } });
  assert.equal(staffDestination(session('MARSHAL')), '/marshal');
  assert.equal(staffDestination({ ...session('MARSHAL'), raceOps: {} }), '');
  assert.equal(staffDestination(session('MEDICAL')), ''); assert.equal(staffDestination(session('CHECKPOINT')), '');
});
