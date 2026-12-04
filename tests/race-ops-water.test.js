const { it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
process.env.JWT_SECRET = 'thu-tram-nuoc';
const { app } = require('../src/backend/server');
const { createBackendHarness } = require('./helpers/backendHarness');
const harness = createBackendHarness({ app, dbName: 'runfurther_water' });
const { request, createUser } = harness;
const { race, actor, report, ticket } = require('./helpers/raceStationFixtures').fixtures(harness);
before(harness.start); after(harness.stop);

it('V3 · còn khoảng chỉ gồm cự ly tới trạm, giữ lượt ngang km và trừ lượt xa hơn cùng người đã dừng', async () => {
  const f = await race(), water = await actor(f, 'WATER_STATION', { km: 10 });
  const same = await actor(f, 'CHECKPOINT', { km: 10 }), beyond = await actor(f, 'CHECKPOINT', { km: 15 });
  await ticket(f);
  const atStation = await ticket(f), pastStation = await ticket(f);
  const short = await require('../src/backend/models/EventCategory').create({ eventId: f.event._id, code: '5K', name: '5K', distance: 5, quotaTotal: 10 });
  await ticket(f, { categoryId: short._id });
  for (const status of ['FINISHED', 'DNF', 'DNS', 'DQ']) await ticket(f, { finishResult: { status } });
  await mongoose.connection.collection('checkpointpasses').insertMany([
    { eventId: f.event._id, registrationId: atStation._id, stationId: same.station._id },
    { eventId: f.event._id, registrationId: pastStation._id, stationId: beyond.station._id },
  ]);
  const response = await request(f.path + '/water', water.auth);
  assert.equal(response.status, 200);
  assert.equal(response.body.stations[0].remainingEstimate, 2, 'Chỉ người còn tới trạm và người vừa qua checkpoint ngang km được tính');
  await require('../src/backend/models/Registration').deleteOne({ _id: atStation._id });
  assert.equal((await request(f.path + '/water', water.auth)).body.stations[0].remainingEstimate, 1, 'Không đếm người chạy 5K tại trạm km 10');
});

it('V5 · điều hành gom lượt qua đúng giải một lần cho mọi trạm nước và dùng index thay quét toàn bộ', async () => {
  const f = await race(), foreign = await race();
  await actor(f, 'WATER_STATION', { km: 5 }); await actor(f, 'WATER_STATION', { km: 10 });
  const checkpoint = await actor(f, 'CHECKPOINT', { km: 15 }), reg = await ticket(f);
  const Pass = require('../src/backend/models/CheckpointPass'); await Pass.init();
  await Pass.collection.insertMany(Array.from({ length: 5006 }, () => ({ eventId: foreign.event._id,
    stationId: checkpoint.station._id, registrationId: new mongoose.Types.ObjectId() })));
  await Pass.collection.insertOne({ eventId: foreign.event._id, stationId: checkpoint.station._id, registrationId: reg._id });
  const reads = [], previousDebug = mongoose.get('debug');
  mongoose.set('debug', (collection, method, ...args) => { if (collection === 'checkpointpasses') reads.push({ method, args }); });
  let response;
  try { response = await request(f.path + '/water', { as: f.owner }); } finally { mongoose.set('debug', previousDebug); }
  assert.equal(response.status, 200);
  assert.equal(reads.length, 1, 'Chỉ đọc và gom lượt qua một lần cho mọi trạm nước');
  assert.equal(reads[0].method, 'aggregate');
  assert.deepEqual(response.body.stations.map(row => row.remainingEstimate), [1, 1]);
  const plan = await Pass.aggregate(reads[0].args[0]).explain('executionStats');
  assert.doesNotMatch(JSON.stringify(plan), /COLLSCAN/, 'Lượt qua phải được lọc bằng index theo giải và trạm');
  const stats = plan.executionStats || plan.stages?.find(row => row.$cursor)?.$cursor.executionStats;
  assert.ok(stats && stats.totalDocsExamined < 5006, JSON.stringify(plan));
});

it('hết Nước hoặc Đá lạnh luôn báo khẩn cao; món khác hết là vừa, gửi lại không trùng', async () => {
  const f = await race(), water = await actor(f);
  for (const item of ['WATER', 'ELECTROLYTE', 'FRUIT', 'ICE', 'TOWEL', 'CUP']) {
    for (const level of ['FULL', 'LOW', 'EMPTY']) {
      const body = { kind: 'SUPPLY', clientId: randomUUID(), severity: 'LOW', payload: { item, level } };
      const saved = await report(f, water, body);
      assert.equal(saved.status, 201, JSON.stringify(saved.body));
      assert.equal(saved.body.report.severity, level === 'EMPTY' ? ['WATER', 'ICE'].includes(item) ? 'HIGH' : 'MEDIUM' : level === 'LOW' ? 'MEDIUM' : 'LOW');
      const replay = await report(f, water, body);
      assert.equal(replay.status, 200); assert.equal(replay.body.report._id, saved.body.report._id);
    }
  }
  assert.equal(await mongoose.connection.collection('stationreports').countDocuments({ eventId: f.event._id }), 18);
});

it('chỉ trạm nước đổi kho; không nhận món hoặc mức sai và không cho chọn trạm khác', async () => {
  const f = await race(), water = await actor(f), marshal = await actor(f, 'MARSHAL');
  for (const [who, body, status] of [[marshal, { payload: { item: 'WATER', level: 'EMPTY' } }, 403], [water, { payload: { item: 'OTHER', level: 'FULL' } }, 400], [water, { payload: { item: 'WATER', level: 'BAD' } }, 400], [water, { stationId: String(marshal.station._id), payload: { item: 'WATER', level: 'FULL' } }, 400]]) {
    const response = await report(f, who, { kind: 'SUPPLY', ...body }); assert.equal(response.status, status, JSON.stringify(response.body));
  }
});

it('hai người cùng trạm thấy kho chung theo giờ bấm, điều hành thấy mọi trạm kể cả chưa báo', async () => {
  const f = await race(), one = await actor(f), two = await actor(f, 'WATER_STATION', { station: one.station }), other = await actor(f), foreign = await race();
  await actor(foreign);
  const now = Date.now();
  await report(f, one, { kind: 'SUPPLY', occurredAt: new Date(now).toISOString(), payload: { item: 'WATER', level: 'FULL' } });
  await report(f, two, { kind: 'SUPPLY', occurredAt: new Date(now - 60000).toISOString(), payload: { item: 'WATER', level: 'EMPTY' } });
  const own = await request(f.path + '/water', two.auth);
  assert.equal(own.status, 200, JSON.stringify(own.body)); assert.equal(own.body.stations.length, 1);
  assert.equal(own.body.stations[0].supplies.WATER.level, 'FULL');
  const all = await request(f.path + '/water', { as: f.owner });
  assert.equal(all.status, 200); assert.equal(all.body.stations.length, 2);
  assert.deepEqual(all.body.stations.find(row => row._id === String(other.station._id)).supplies, {});
  for (const role of ['TIMING', 'VOLUNTEER']) {
    const denied = await actor(f, role); assert.equal((await request(f.path + '/water', denied.auth)).status, 403);
  }
});

it('ước lượng chưa qua trừ người về, bỏ cuộc, chưa điểm danh và checkpoint từ km trạm trở đi', async () => {
  const f = await race(), water = await actor(f), beforeStation = await actor(f, 'CHECKPOINT', { km: 3 }), afterStation = await actor(f, 'CHECKPOINT', { km: 8 });
  await ticket(f); const before = await ticket(f), beyond = await ticket(f);
  await ticket(f, { finishResult: { status: 'DNF' } }); await ticket(f, { finishResult: { gunTime: '1:00:00' } });
  await ticket(f, { logistics: { hasCheckedIn: false } }); await ticket(f, { finishResult: { status: 'DNS' } });
  await mongoose.connection.collection('checkpointpasses').insertMany([{ eventId: f.event._id, registrationId: before._id, stationId: beforeStation.station._id }, { eventId: f.event._id, registrationId: beyond._id, stationId: afterStation.station._id }]);
  const response = await request(f.path + '/water', water.auth);
  assert.equal(response.status, 200, JSON.stringify(response.body)); assert.equal(response.body.stations[0].remainingEstimate, 2);
  assert.equal(response.body.estimated, true);
});

it('báo người chạy cần trợ giúp đến mọi tài khoản Y tế cùng giải, không lộ báo cáo thường hoặc giải khác', async () => {
  const f = await race(), foreign = await race(), water = await actor(f), medics = [];
  for (let i = 0; i < 2; i++) medics.push(await actor(f, 'MEDICAL', { user: await createUser() }));
  const sent = await report(f, water, { kind: 'URGENT', severity: 'HIGH', payload: { reason: 'Người chạy cần trợ giúp', needsMedical: true } });
  await report(f, water, { kind: 'INCIDENT', payload: { reason: 'Báo cáo thường' } });
  await report(foreign, await actor(foreign), { kind: 'URGENT', payload: { needsMedical: true } });
  for (const medic of medics) {
    const response = await request(f.path + '/health-alerts', medic.auth);
    assert.equal(response.status, 200, JSON.stringify(response.body)); assert.deepEqual(response.body.reports.map(row => row._id), [sent.body.report._id]);
  }
  assert.equal((await request(f.path + '/reports', { as: f.owner })).body.reports.some(row => row._id === sent.body.report._id), true);
  assert.equal((await request(f.path + '/health-alerts', water.auth)).status, 403);
  const pin = await actor(f, 'MEDICAL'); assert.equal((await request(f.path + '/health-alerts', pin.auth)).status, 403);
});

it('mất phản hồi tiếp nước gửi lại đúng UUID và giờ bấm; hết nước kích hoạt cảnh báo điều hành', async () => {
  const { createStaffQueue } = await import('../src/lib/staffQueue.mjs');
  const { newUrgentReports } = await import('../src/lib/staffOps.mjs');
  const f = await race(), water = await actor(f), data = new Map(); let lost = true;
  const queue = createStaffQueue({ eventId: String(f.event._id), accountId: String(water.account._id), storage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) },
    request: async (path, options) => { const result = await request(f.path + path, { method: options.method, ...water.auth, body: JSON.parse(options.body) }); if (lost) throw Error('Mất phản hồi'); return result.body; } });
  const row = await queue.enqueue('/reports', { kind: 'SUPPLY', payload: { item: 'WATER', level: 'EMPTY' } });
  await queue.drain(); lost = false; await queue.retry(row.clientId); await queue.drain();
  assert.equal(queue.items().length, 0); assert.equal(await mongoose.connection.collection('stationreports').countDocuments({ eventId: f.event._id }), 1);
  const reports = (await request(f.path + '/reports', { as: f.owner })).body.reports;
  assert.equal(reports[0].occurredAt, row.body.occurredAt); assert.equal(newUrgentReports([], reports).length, 1);
});
