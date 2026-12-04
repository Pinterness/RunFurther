const { it, before, after } = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = 'thu-ho-tro-chung';
const { app } = require('../src/backend/server');
const { createBackendHarness } = require('./helpers/backendHarness');
const EventAccount = require('../src/backend/models/EventAccount');
const VolunteerApplication = require('../src/backend/models/VolunteerApplication');
const harness = createBackendHarness({ app, dbName: 'runfurther_support_station' });
const { request } = harness;
const { race, actor, report } = require('./helpers/raceStationFixtures').fixtures(harness);
before(harness.start); after(harness.stop);

it('S2 · danh sách việc chỉ nhận chữ thuần, chặn HTML khi tạo, sửa và duyệt phân công', async () => {
  const f = await race(), support = await actor(f, 'VOLUNTEER'), html = '<img src=x onerror=alert(1)>';
  const changed = await request(f.path + '/assignments/' + support.account._id + '/tasks', { method: 'PUT', as: f.owner, body: { tasks: [html] } });
  assert.equal(changed.status, 400, 'Việc được giao không được nhận thẻ HTML'); assert.match(changed.body.message, /chữ thuần.*HTML/);
  const created = await request(f.admin + '/staff', { method: 'POST', as: f.owner,
    body: { employeeName: 'Hỗ trợ', accountType: 'VOLUNTEER', stationId: String(support.station._id), tasks: [html] } });
  assert.equal(created.status, 400);
  const application = await VolunteerApplication.create({ eventId: f.event._id, desiredRole: 'VOLUNTEER', applicant: { fullName: 'Ứng viên', email: 'test@test.local', phone: '0900000000' } });
  const reviewed = await request(f.path + '/volunteers/' + application._id + '/review', { method: 'POST', as: f.owner,
    body: { status: 'APPROVED', stationId: String(support.station._id), tasks: [html] } });
  assert.equal(reviewed.status, 400);
  assert.deepEqual((await EventAccount.findById(support.account._id).lean()).assignment.tasks || [], []);
});

it('Chủ giải giao tối đa 20 việc khi phân công trực tiếp, người trực đọc đúng việc qua phiên', async () => {
  const f = await race(), support = await actor(f, 'VOLUNTEER'), tasks = ['  Hướng dẫn tới khu gửi đồ  ', 'Giữ lối ra thông thoáng'];
  const created = await request(f.admin + '/staff', { as: f.owner, method: 'POST', body: { employeeName: 'Người hỗ trợ', accountType: 'VOLUNTEER', stationId: String(support.station._id), tasks } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual(created.body.account.assignment.tasks, tasks.map(row => row.trim()));
  const auth = { headers: { 'x-login-code': created.body.account.loginCode } };
  assert.deepEqual((await request(f.path + '/session', auth)).body.staff.assignment.tasks, tasks.map(row => row.trim()));
  const updated = await request(f.admin + '/staff/' + created.body.account._id, { as: f.owner, method: 'PATCH', body: { tasks: Array(20).fill('a'.repeat(200)) } });
  assert.equal(updated.status, 200); assert.equal(updated.body.account.assignment.tasks.length, 20);
  const moved = await request(f.admin + '/staff/' + created.body.account._id, { as: f.owner, method: 'PATCH', body: { stationId: String(support.station._id) } });
  assert.equal(moved.body.account.assignment.tasks.length, 20);
});

it('không nhận quá 20 việc, dòng trên 200 ký tự, kiểu sai hoặc dòng xuống hàng', async () => {
  const f = await race(), support = await actor(f, 'VOLUNTEER');
  for (const tasks of [Array(21).fill('Việc'), ['a'.repeat(201)], 'Một việc', [123], [''], ['hai\ndòng'], null]) {
    const response = await request(f.admin + '/staff', { as: f.owner, method: 'POST', body: { employeeName: 'Người hỗ trợ', accountType: 'VOLUNTEER', stationId: String(support.station._id), tasks } });
    assert.equal(response.status, 400, JSON.stringify(tasks) + ': ' + JSON.stringify(response.body));
  }
});

it('Quản lý nhân sự giao việc lúc duyệt tình nguyện viên và sửa danh sách sau duyệt', async () => {
  const f = await race(), support = await actor(f, 'VOLUNTEER'), manager = await actor(f, 'STAFF_MANAGER');
  const application = await VolunteerApplication.create({ eventId: f.event._id, desiredRole: 'VOLUNTEER', applicant: { fullName: 'Ứng viên hỗ trợ', email: 'ungvien@test.local', phone: '0900000000' } });
  const reviewed = await request(f.path + '/volunteers/' + application._id + '/review', { method: 'POST', ...manager.auth, body: { status: 'APPROVED', stationId: String(support.station._id), tasks: ['Đón khách'] } });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
  const assigned = await EventAccount.findById(reviewed.body.application.eventAccountId).lean();
  assert.deepEqual(assigned.assignment.tasks, ['Đón khách']);
  const listing = await request(f.path + '/assignments', manager.auth);
  assert.equal(listing.status, 200); assert.equal(listing.body.assignments.some(row => row.id === String(assigned._id)), true);
  assert.equal(JSON.stringify(listing.body).includes('loginCode'), false);
  const changed = await request(f.path + '/assignments/' + assigned._id + '/tasks', { method: 'PUT', ...manager.auth, body: { tasks: ['Thu dọn khu đón khách'] } });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.deepEqual((await EventAccount.findById(assigned._id).lean()).assignment.tasks, ['Thu dọn khu đón khách']);
  const clear = await request(f.path + '/assignments/' + assigned._id + '/tasks', { method: 'PUT', as: f.owner, body: { tasks: [] } });
  assert.equal(clear.status, 200); assert.deepEqual((await EventAccount.findById(assigned._id).lean()).assignment.tasks, []);
});

it('người trực chỉ xem, không đổi việc; quản lý không sửa giải khác hoặc kèm đổi vai trò', async () => {
  const f = await race(), foreign = await race(), support = await actor(f, 'VOLUNTEER'), manager = await actor(f, 'STAFF_MANAGER'), other = await actor(foreign, 'VOLUNTEER');
  const path = f.path + '/assignments/' + support.account._id + '/tasks';
  assert.equal((await request(f.path + '/assignments', support.auth)).status, 403);
  assert.equal((await request(path, { method: 'PUT', ...support.auth, body: { tasks: ['Tự sửa'] } })).status, 403);
  assert.equal((await request(f.path + '/assignments/' + other.account._id + '/tasks', { method: 'PUT', ...manager.auth, body: { tasks: ['Sai giải'] } })).status, 404);
  assert.equal((await request(path, { method: 'PUT', ...manager.auth, body: { tasks: ['Việc'], accountType: 'EVENT_ADMIN' } })).status, 400);
  assert.equal((await request(path, { method: 'PUT', ...manager.auth, body: { tasks: Array(21).fill('Việc') } })).status, 400);
  assert.equal((await EventAccount.findById(support.account._id)).accountType, 'VOLUNTEER');
});

it('Hỗ trợ chung mở màn theo phân công, gửi sự cố chung và nhận bảng tin điều hành', async () => {
  const { staffDestination } = await import('../src/lib/staffNavigation.mjs');
  assert.equal(staffDestination({ staff: { accountType: 'VOLUNTEER' }, raceOps: { canCreateReport: true } }), '/support');
  const f = await race(), support = await actor(f, 'VOLUNTEER');
  const sent = await report(f, support, { kind: 'INCIDENT', payload: { reason: 'Khu gửi đồ cần thêm người' } });
  assert.equal(sent.status, 201);
  const broadcast = await request(f.path + '/broadcasts', { as: f.owner, method: 'POST', body: { clientId: require('node:crypto').randomUUID(), message: 'Mở cổng phía đông', audience: ['VOLUNTEER'] } });
  assert.equal(broadcast.status, 201, JSON.stringify(broadcast.body));
  const received = await request(f.path + '/broadcasts', support.auth);
  assert.equal(received.status, 200); assert.equal(received.body.broadcasts[0].message, 'Mở cổng phía đông');
});
