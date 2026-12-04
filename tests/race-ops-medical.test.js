const { it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
process.env.JWT_SECRET = 'thu-y-te-ngay-dua';
const { app } = require('../src/backend/server');
const { createBackendHarness } = require('./helpers/backendHarness');
const harness = createBackendHarness({ app, dbName: 'runfurther_medical' });
const { request, createUser } = harness;
const { race, actor, ticket } = require('./helpers/raceStationFixtures').fixtures(harness);
before(harness.start); after(harness.stop);
const db = name => mongoose.connection.collection(name);
const medic = async f => actor(f, 'MEDICAL', { user: await createUser() });
const createCase = (f, who, body = {}) => request(f.path + '/medical/cases', { method: 'POST', ...who.auth,
  body: { clientId: randomUUID(), unknownDescription: 'Áo xanh, tại lều y tế', triage: 'YELLOW', problem: 'CRAMP', treatment: 'Đang theo dõi riêng', ...body } });
const closeCase = (f, who, id, body = {}) => request(f.path + '/medical/cases/' + id + '/close', { method: 'POST', ...who.auth,
  body: { clientId: randomUUID(), outcome: 'CONTINUE', treatment: 'Đã xử lý riêng', ...body } });

it('S3 · phân loại y tế kiểu mảng hoặc object trả MEDICAL_INVALID bằng tiếng Việt, không lộ lỗi Mongoose', async () => {
  const f = await race(), who = await medic(f);
  for (const change of [{ triage: ['GREEN'] }, { triage: { value: 'GREEN' } }, { problem: ['CRAMP'] }]) {
    const result = await createCase(f, who, change);
    assert.equal(result.status, 400); assert.equal(result.body.code, 'MEDICAL_INVALID', JSON.stringify(result.body));
    assert.match(result.body.message, /phân loại.*vấn đề/); assert.doesNotMatch(JSON.stringify(result.body), /Cast to|Mongoose|String/);
  }
  assert.equal(await db('medicalcases').countDocuments({ eventId: f.event._id }), 0);
});

it('C4 · nhật ký cho biết tên người đọc, giao diện chỉ hiện sáu ký tự cuối mã ca và không thêm thông tin sức khỏe', async () => {
  const f = await race(), who = await medic(f), opened = await createCase(f, who);
  await request(f.path + '/medical/cases/' + opened.body.receipt.caseId, who.auth);
  const log = await request(f.path + '/medical/access-log', { as: f.owner });
  assert.equal(log.status, 200);
  const entry = log.body.entries.find(row => row.userId === String(who.account.userId));
  assert.equal(entry.readerName, who.account.employeeName, 'Nhật ký phải hiện tên người đọc thay cho ObjectId');
  assert.doesNotMatch(JSON.stringify(log.body), /Đang theo dõi riêng|unknownDescription|emergencyPhone/);
  const view = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/components/staff/MedicalStation.jsx'), 'utf8');
  assert.ok(view.includes('row.readerName')); assert.ok(view.includes('row.caseId.slice(-6)')); assert.ok(!view.includes('Tài khoản {row.userId}'));
});

it('Y tế không đăng nhập bằng PIN và PIN không dùng được trực tiếp ở middleware', async () => {
  const f = await race(), who = await medic(f);
  const login = await request(f.path + '/login', { method: 'POST', body: { loginCode: who.account.loginCode } });
  assert.equal(login.status, 403, 'Y tế phải đăng nhập bằng tài khoản thật');
  const pin = { headers: { 'x-login-code': who.account.loginCode } };
  assert.equal((await request(f.path + '/session', pin)).status, 403);
  assert.equal((await request(f.path + '/health-alerts', pin)).status, 403);
  assert.equal((await request(f.path + '/session', who.auth)).status, 200);
});

it('cấp quyền Y tế trực tiếp hoặc đổi vai trò đều bắt buộc tài khoản đang hoạt động', async () => {
  const f = await race(), who = await actor(f);
  const station = (await medic(f)).station;
  const body = { employeeName: 'Người trực Y tế', accountType: 'MEDICAL', stationId: String(station._id) };
  assert.equal((await request(f.admin + '/staff', { method: 'POST', as: f.owner, body })).status, 400);
  assert.equal((await request(f.admin + '/staff/' + who.account._id, { method: 'PATCH', as: f.owner, body })).status, 400);
  const user = await createUser();
  const granted = await request(f.admin + '/staff', { method: 'POST', as: f.owner, body: { ...body, email: user.email } });
  assert.equal(granted.status, 201); assert.equal(granted.body.account.loginCode, undefined, 'Không cấp PIN cho người trực Y tế');
});

it('Chủ giải vẫn khóa được phân công Y tế cũ thiếu tài khoản, nhưng không mở lại quyền', async () => {
  const f = await race(), legacy = await actor(f, 'MEDICAL');
  const patch = status => request(f.admin + '/staff/' + legacy.account._id, { method: 'PATCH', as: f.owner, body: { status } });
  const revoked = await patch('INACTIVE'); assert.equal(revoked.status, 200, 'Không được cản việc thu hồi quyền Y tế cũ');
  assert.equal(revoked.body.account.status, 'INACTIVE');
  assert.equal((await patch('ACTIVE')).status, 400);
});

it('duyệt đơn Y tế có tài khoản thật không trả PIN cho người duyệt hay ứng viên', async () => {
  const f = await race(), user = await createUser(), station = (await medic(f)).station;
  const VolunteerApplication = require('../src/backend/models/VolunteerApplication');
  const application = await VolunteerApplication.create({ eventId: f.event._id, userId: user.id, desiredRole: 'MEDICAL', applicant: { fullName: 'Y tế ứng tuyển', email: user.email, phone: '0901234567' } });
  const result = await request(f.path + '/volunteers/' + application._id + '/review', { method: 'POST', as: f.owner,
    body: { status: 'APPROVED', assignedRole: 'MEDICAL', stationId: String(station._id) } });
  assert.equal(result.status, 200); assert.equal(result.body.loginCode ?? null, null, 'Phân công Y tế không cấp mã dùng chung');
  const mine = await request('/staff/volunteers/me', { as: user }); assert.equal(mine.body.applications[0].loginCode, null);
  const staff = await request(f.admin + '/staff', { as: f.owner });
  assert.equal(staff.body.accounts.find(account => account.userId?._id === user.id).loginCode, undefined);
});

it('duyệt đơn Y tế gửi khi chưa đăng nhập không được cấp tài khoản chỉ có PIN', async () => {
  const f = await race(), station = (await medic(f)).station;
  const VolunteerApplication = require('../src/backend/models/VolunteerApplication');
  const application = await VolunteerApplication.create({ eventId: f.event._id, desiredRole: 'MEDICAL', applicant: { fullName: 'Khách', email: 'khach@test.local', phone: '0901234567' } });
  const result = await request(f.path + '/volunteers/' + application._id + '/review', { method: 'POST', as: f.owner,
    body: { status: 'APPROVED', assignedRole: 'MEDICAL', stationId: String(station._id) } });
  assert.equal(result.status, 400);
  assert.equal((await VolunteerApplication.findById(application._id)).status, 'PENDING');
});

it('Tiếp nước, Tính giờ và Quản lý nhân sự không xem hay ghi ca, nhật ký hoặc thống kê y tế', async () => {
  const f = await race();
  for (const role of ['WATER_STATION', 'TIMING', 'STAFF_MANAGER']) {
    const who = await actor(f, role, { user: await createUser() });
    for (const suffix of ['/medical/cases', '/medical/access-log', '/medical/stats', '/medical/runner?bibNumber=BIB-1']) {
      assert.equal((await request(f.path + suffix, who.auth)).status, 403, role + ' không được xem ' + suffix);
    }
    assert.equal((await createCase(f, who)).status, 403);
  }
});

it('mở ca đúng giải, tra liên hệ từ vé và ghi nhật ký người thật cho mỗi lần xem', async () => {
  const f = await race(), who = await medic(f);
  const reg = await ticket(f, { runnerProfile: { fullName: 'Người con', email: f.owner.email, phone: '0900000000', emergencyContact: 'Người giám hộ', emergencyPhone: '0912345678' } });
  await require('../src/backend/models/RunnerProfile').create({ userId: f.owner.id, bloodType: 'AB+', medicalHistory: 'Bệnh sử của người đặt vé', emergencyContact: { name: 'Sai người', phone: '0999999999', relation: 'Bạn' } });
  const lookup = await request(f.path + '/medical/runner?bibNumber=' + reg.bibNumber, who.auth);
  assert.equal(lookup.status, 200, JSON.stringify(lookup.body));
  assert.deepEqual(lookup.body.runner, { registrationId: String(reg._id), bibNumber: reg.bibNumber, emergencyContact: 'Người giám hộ', emergencyPhone: '0912345678' });
  const saved = await createCase(f, who, { bibNumber: reg.bibNumber, unknownDescription: '' });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.deepEqual(Object.keys(saved.body), ['receipt']);
  const id = saved.body.receipt.caseId;
  for (const auth of [who.auth, { as: f.owner }]) {
    const viewed = await request(f.path + '/medical/cases/' + id, auth);
    assert.equal(viewed.status, 200); assert.equal(viewed.body.case.emergencyContact, 'Người giám hộ');
    assert.equal(viewed.body.case.emergencyPhone, '0912345678');
    assert.doesNotMatch(JSON.stringify(viewed.body), /AB\+|Bệnh sử của người đặt vé|0999999999/);
  }
  const log = await request(f.path + '/medical/access-log', { as: f.owner });
  assert.equal(log.status, 200); assert.ok(log.body.entries.some(row => row.caseId === id && row.userId === who.account.userId.toString()));
  assert.ok(log.body.entries.some(row => row.caseId === id && row.userId === f.owner.id));
  const listed = await request(f.path + '/medical/cases', who.auth);
  assert.equal(listed.body.cases.length, 1);
  assert.ok(await db('medicalaccesslogs').findOne({ eventId: f.event._id, caseId: new mongoose.Types.ObjectId(id), action: 'LIST' }));
  assert.doesNotMatch(JSON.stringify(log.body), /Đang theo dõi riêng|0912345678/);
});

it('người Y tế giải khác không đọc ca, vé hay đóng ca của giải này', async () => {
  const f = await race(), foreign = await race(), who = await medic(f), other = await medic(foreign);
  const saved = await createCase(f, who), reg = await ticket(foreign);
  assert.equal(saved.status, 201);
  assert.equal((await request(f.path + '/medical/cases/' + saved.body.receipt.caseId, other.auth)).status, 403);
  assert.equal((await createCase(f, who, { bibNumber: reg.bibNumber })).status, 404);
  assert.equal((await closeCase(foreign, other, saved.body.receipt.caseId)).status, 404);
});

it('chưa rõ BIB phải mô tả, triage có ba mức và chuyển viện phải ghi bệnh viện', async () => {
  const f = await race(), who = await medic(f);
  for (const body of [{ unknownDescription: '' }, { triage: 'PURPLE' }, { problem: 'INVALID' }, { treatment: 'x'.repeat(2001) }]) {
    assert.equal((await createCase(f, who, body)).status, 400);
  }
  const saved = await createCase(f, who, { triage: 'RED' }); assert.equal(saved.status, 201);
  assert.equal((await closeCase(f, who, saved.body.receipt.caseId, { outcome: 'HOSPITAL' })).status, 400);
  const closed = await closeCase(f, who, saved.body.receipt.caseId, { outcome: 'HOSPITAL', hospitalName: 'Bệnh viện thử' });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  const viewed = await request(f.path + '/medical/cases/' + saved.body.receipt.caseId, who.auth);
  assert.equal(viewed.body.case.status, 'CLOSED'); assert.equal(viewed.body.case.hospitalName, 'Bệnh viện thử');
});

it('ngừng tim tự gọi xe và phát bảng tin chung chỉ có vị trí, không lọt thông tin ca', async () => {
  const f = await race(), who = await medic(f), reg = await ticket(f);
  const saved = await createCase(f, who, { bibNumber: reg.bibNumber, triage: 'RED', problem: 'CARDIAC_ARREST', issue: 'Thông tin sức khỏe kín', treatment: 'Điều trị kín' });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const reports = await db('stationreports').find({ eventId: f.event._id }).toArray();
  const broadcasts = await db('opsbroadcasts').find({ eventId: f.event._id }).toArray();
  assert.equal(reports.length, 1); assert.equal(reports[0].severity, 'HIGH'); assert.equal(reports[0].payload.needsMedical, true);
  assert.match(reports[0].payload.reason, /Cần xe cứu thương/); assert.match(broadcasts[0].message, /Cần hỗ trợ khẩn.*km/);
  assert.equal(broadcasts[0].audience, 'ALL');
  assert.doesNotMatch(JSON.stringify({ reports, broadcasts }), new RegExp(reg.bibNumber + '|Thông tin sức khỏe kín|Điều trị kín|CARDIAC_ARREST|Ngừng tim|' + saved.body.receipt.caseId));
  assert.equal(await db('raceopscommands').countDocuments({ eventId: f.event._id }), 0);
  assert.equal(await db('timingcommands').countDocuments({ eventId: f.event._id }), 0);
});

it('gửi lại mở ca đồng thời chỉ có một ca, một lần báo khẩn và một số đếm ẩn danh', async () => {
  const f = await race(), who = await medic(f), body = { clientId: randomUUID(), triage: 'RED', problem: 'CARDIAC_ARREST' };
  const responses = await Promise.all([createCase(f, who, body), createCase(f, who, body)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 201]);
  assert.equal(responses[0].body.receipt.caseId, responses[1].body.receipt.caseId);
  assert.equal(await db('medicalcases').countDocuments({ eventId: f.event._id }), 1);
  assert.equal(await db('stationreports').countDocuments({ eventId: f.event._id }), 1);
  assert.equal(await db('opsbroadcasts').countDocuments({ eventId: f.event._id }), 1);
  assert.equal((await db('medicalstats').findOne({ eventId: f.event._id })).count, 1);
  assert.equal((await createCase(f, who, { ...body, triage: 'GREEN' })).status, 409);
  assert.equal((await createCase(f, await medic(f), body)).status, 409);
});

it('chọn ngừng tim gọi xe ngay và ca gửi sau dùng lại cảnh báo, không gọi trùng', async () => {
  const f = await race(), who = await medic(f), alertClientId = randomUUID();
  const alerted = await request(f.path + '/medical/ambulance', { method: 'POST', ...who.auth, body: { clientId: alertClientId, notifyAll: true } });
  assert.equal(alerted.status, 201);
  assert.equal(await db('opsbroadcasts').countDocuments({ eventId: f.event._id }), 1, 'Chọn ngừng tim phải phát bảng tin ngay');
  const saved = await createCase(f, who, { problem: 'CARDIAC_ARREST', triage: 'RED', alertClientId });
  assert.equal(saved.status, 201);
  assert.equal(await db('stationreports').countDocuments({ eventId: f.event._id }), 1);
  assert.equal(await db('opsbroadcasts').countDocuments({ eventId: f.event._id }), 1);
});

it('không hiện dữ liệu y tế từ cache HTTP và phân trang ca vẫn ghi nhật ký từng ca', async () => {
  const f = await race(), who = await medic(f);
  const saved = await createCase(f, who); assert.equal(saved.status, 201);
  const response = await fetch(harness.baseUrl() + f.path + '/medical/cases', { headers: { Authorization: 'Bearer ' + who.auth.as.token } });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.status, 200);
  const body = await response.json(); assert.equal(body.cases.length, 1);
  const next = await request(f.path + '/medical/cases?afterId=' + saved.body.receipt.caseId, who.auth);
  assert.equal(next.status, 200); assert.equal(next.body.cases.length, 0);
});

it('dừng cuộc đua đặt DNF qua luật P25 và kết quả công khai hiện DNF không có hạng', async () => {
  const f = await race(), who = await medic(f), reg = await ticket(f);
  const saved = await createCase(f, who, { bibNumber: reg.bibNumber }); assert.equal(saved.status, 201);
  const body = { clientId: randomUUID(), outcome: 'STOP', treatment: 'Xử lý kín' };
  const closed = await closeCase(f, who, saved.body.receipt.caseId, body);
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  assert.deepEqual((await require('../src/backend/models/Registration').findById(reg._id).lean()).finishResult, { status: 'DNF' });
  const result = await request('/events/' + f.event.slug + '/results');
  assert.equal(result.status, 200); const row = result.body.results.find(row => row.bibNumber === reg.bibNumber);
  assert.equal(row.resultStatus, 'DNF'); assert.equal(row.rank, null);
  assert.doesNotMatch(JSON.stringify(result.body), /Xử lý kín|CRAMP|treatment/);
  const replay = await closeCase(f, who, saved.body.receipt.caseId, body);
  assert.deepEqual(replay.body, closed.body);
});

it('đóng ca không ghi đè kết quả FINISHED của máy tính giờ và cho chạy tiếp không đặt DNF', async () => {
  const f = await race(), who = await medic(f), reg = await ticket(f, { finishResult: { status: 'FINISHED', gunTime: '1:00:00' } });
  const saved = await createCase(f, who, { bibNumber: reg.bibNumber }); assert.equal(saved.status, 201);
  assert.equal((await closeCase(f, who, saved.body.receipt.caseId, { outcome: 'STOP' })).status, 409);
  assert.equal((await request(f.path + '/medical/cases/' + saved.body.receipt.caseId, who.auth)).body.case.status, 'OPEN');
  assert.equal((await closeCase(f, who, saved.body.receipt.caseId)).status, 200);
  assert.equal((await require('../src/backend/models/Registration').findById(reg._id)).finishResult.status, 'FINISHED');
});

it('sau kết thúc giải 72 giờ chỉ đọc và đóng ca, không mở mới hoặc gọi xe', async () => {
  const f = await race(), who = await medic(f), saved = await createCase(f, who); assert.equal(saved.status, 201);
  const Event = require('../src/backend/models/Event');
  await Event.updateOne({ _id: f.event._id }, { $set: { status: 'COMPLETED', completedAt: new Date() } });
  assert.equal((await createCase(f, who)).status, 409);
  assert.equal((await request(f.path + '/medical/ambulance', { method: 'POST', ...who.auth, body: { clientId: randomUUID() } })).status, 409);
  assert.equal((await request(f.path + '/medical/cases', who.auth)).status, 200);
  assert.equal((await closeCase(f, who, saved.body.receipt.caseId)).status, 200);
  await Event.updateOne({ _id: f.event._id }, { $set: { completedAt: new Date(Date.now() - 73 * 3600000) } });
  assert.equal((await request(f.path + '/medical/cases', who.auth)).status, 409);
});

it('TTL tính từ ngày đua cho ca, nhật ký và biên nhận riêng; thống kê ẩn danh có trước khi xóa', async () => {
  const f = await race(), who = await medic(f), saved = await createCase(f, who); assert.equal(saved.status, 201);
  await request(f.path + '/medical/cases/' + saved.body.receipt.caseId, who.auth);
  const expected = +f.event.dateInfo.raceDate + 90 * 86400000;
  for (const name of ['medicalcases', 'medicalaccesslogs', 'medicalcommands']) {
    const rows = await db(name).find({ eventId: f.event._id }).toArray(); assert.ok(rows.length);
    for (const row of rows) assert.equal(+row.purgeAt, expected, name);
    assert.ok((await db(name).indexes()).some(index => index.key.purgeAt === 1 && index.expireAfterSeconds === 0));
  }
  const stats = await db('medicalstats').findOne({ eventId: f.event._id });
  assert.deepEqual(Object.keys(stats).sort(), ['_id', 'count', 'eventId', 'problem', 'triage'].sort()); assert.equal(stats.count, 1);
  await db('medicalcases').deleteMany({ eventId: f.event._id });
  assert.equal((await request(f.path + '/medical/stats', { as: f.owner })).body.stats[0].count, 1);
});

it('chỉ Chủ giải chỉnh thời hạn 30–180 ngày và cập nhật cả ca, log, biên nhận đã tồn tại', async () => {
  const f = await race(), who = await medic(f), saved = await createCase(f, who); assert.equal(saved.status, 201);
  await request(f.path + '/medical/cases', who.auth);
  const put = (days, auth = { as: f.owner }) => request(f.path + '/medical/retention', { method: 'PUT', ...auth, body: { days } });
  for (const days of [29, 181, 30.5, '90']) assert.equal((await put(days)).status, 400);
  assert.equal((await put(30, who.auth)).status, 403);
  assert.equal((await put(30)).status, 200);
  for (const name of ['medicalcases', 'medicalaccesslogs', 'medicalcommands']) {
    for (const row of await db(name).find({ eventId: f.event._id }).toArray()) assert.equal(+row.purgeAt, +f.event.dateInfo.raceDate + 30 * 86400000);
  }
  const another = await createCase(f, who); assert.equal(another.status, 201);
  assert.equal(+(await db('medicalcases').findOne({ _id: new mongoose.Types.ObjectId(another.body.receipt.caseId) })).purgeAt, +f.event.dateInfo.raceDate + 30 * 86400000);
});

it('ca quá hạn biến mất khỏi API ngay cả khi MongoDB chưa chạy TTL', async () => {
  const f = await race(), who = await medic(f), saved = await createCase(f, who); assert.equal(saved.status, 201);
  await db('medicalcases').updateOne({ eventId: f.event._id }, { $set: { purgeAt: new Date(Date.now() - 1000) } });
  assert.equal((await request(f.path + '/medical/cases', who.auth)).body.cases.length, 0);
  assert.equal((await request(f.path + '/medical/cases/' + saved.body.receipt.caseId, who.auth)).status, 404);
});

it('gọi xe thủ công gửi lại không trùng, chỉ có trạm và không nhận nội dung sức khỏe tùy ý', async () => {
  const f = await race(), who = await medic(f), body = { clientId: randomUUID(), issue: 'Không được chuyển ra bảng tin' };
  for (let i = 0; i < 2; i++) {
    const response = await request(f.path + '/medical/ambulance', { method: 'POST', ...who.auth, body });
    assert.equal(response.status, i ? 200 : 201, JSON.stringify(response.body));
  }
  assert.equal(await db('stationreports').countDocuments({ eventId: f.event._id }), 1);
  assert.doesNotMatch(JSON.stringify(await db('stationreports').find({ eventId: f.event._id }).toArray()), /Không được chuyển/);
});

it('hàng đợi y tế mất phản hồi gửi lại đúng lệnh, xóa nội dung sau thành công và không đưa vào onSent chung', async () => {
  const { createStaffQueue } = await import('../src/lib/staffQueue.mjs');
  const values = new Map(), storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const calls = [], sent = []; let lost = true;
  const queue = createStaffQueue({ storage, eventId: 'e'.repeat(24), accountId: 'a'.repeat(24), onSent: (...args) => sent.push(args), request: async (path, options) => {
    calls.push(JSON.parse(options.body)); if (lost) throw Error('Mất phản hồi'); return { receipt: { caseId: 'c'.repeat(24) } };
  } });
  const row = await queue.enqueue('/medical/cases', { unknownDescription: 'Áo xanh', triage: 'RED', problem: 'OTHER', issue: 'Thông tin kín', treatment: 'Xử lý kín' });
  await queue.drain(); lost = false; await queue.retry(row.clientId); await queue.drain();
  assert.deepEqual(calls[0], calls[1]); assert.equal(queue.items().length, 0);
  assert.doesNotMatch(JSON.stringify([...values.values()]), /Thông tin kín|Xử lý kín/);
  assert.doesNotMatch(JSON.stringify(sent), /Thông tin kín|Xử lý kín/);
});

it('hàng đợi giữ đúng thứ tự mở/đóng ca, xóa khi thoát và không lộ chi tiết lỗi y tế', async () => {
  const { createStaffQueue } = await import('../src/lib/staffQueue.mjs');
  const values = new Map(), storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }; let calls = 0;
  const queue = createStaffQueue({ storage, eventId: 'e'.repeat(24), accountId: 'a'.repeat(24), request: async () => { calls++; throw Object.assign(Error('Thông tin kín'), { status: 409, details: { treatment: 'Xử lý kín' } }); } });
  await queue.enqueue('/medical/cases/' + 'c'.repeat(24) + '/close', { outcome: 'STOP', treatment: 'Xử lý kín' });
  await queue.enqueue('/medical/cases/' + 'c'.repeat(24) + '/close', { outcome: 'CONTINUE', treatment: 'Khác' });
  await queue.drain(); assert.equal(calls, 1);
  assert.equal(queue.items()[0].error.details, undefined); assert.doesNotMatch(queue.items()[0].error.message, /Thông tin kín/);
  const other = createStaffQueue({ storage, eventId: 'e'.repeat(24), accountId: 'b'.repeat(24), request: async () => { calls++; } });
  await other.drain(); assert.equal(calls, 1);
  await queue.clear(); assert.equal(queue.items().length, 0);
});

it('ca và yêu cầu xe giữ giờ bấm đã chỉnh server khi hàng đợi gửi bù sau mất mạng', async () => {
  const { createStaffQueue } = await import('../src/lib/staffQueue.mjs');
  const f = await race(), who = await medic(f), values = new Map(), now = Date.now() - 300000, offset = 1500;
  const queue = createStaffQueue({ storage: { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }, now: () => now,
    eventId: String(f.event._id), accountId: String(who.account._id), request: async (path, options) => {
      const result = await request(f.path + path, { method: 'POST', ...who.auth, body: JSON.parse(options.body) }); assert.ok(result.status < 300, JSON.stringify(result.body)); return result.body;
    } });
  const opened = await queue.enqueue('/medical/cases', { unknownDescription: 'Áo xanh', triage: 'RED', problem: 'CARDIAC_ARREST', issue: 'Ghi chú kín' }, { clockOffsetMs: offset });
  assert.equal(opened.body.occurredAt, new Date(now + offset).toISOString(), 'Ca phải ghi giờ lúc bấm, không dùng lúc gửi');
  await queue.drain();
  const saved = await db('medicalcases').findOne({ eventId: f.event._id });
  assert.equal(+saved.openedAt, now + offset);
  assert.equal(+(await db('stationreports').findOne({ eventId: f.event._id })).occurredAt, now + offset);
  const closed = await closeCase(f, who, String(saved._id), { occurredAt: new Date(now + 60000).toISOString() });
  assert.equal(closed.status, 200); assert.equal(+(await db('medicalcases').findOne({ _id: saved._id })).closedAt, now + 60000);
  const invalid = await createCase(f, who, { occurredAt: 'không-phải-giờ' }); assert.equal(invalid.status, 400);
});

it('nút gọi xe chỉ gửi khi chạm lần hai trong ba giây và quá hạn phải chạm lại', async () => {
  const medical = await import('../src/lib/staffMedical.cjs').catch(() => ({}));
  assert.equal(typeof medical.ambulanceTap, 'function', 'Chưa có xác nhận gọi xe bằng hai lần chạm');
  const first = medical.ambulanceTap(0, 1000); assert.equal(first.send, false); assert.equal(first.armedUntil, 4000);
  assert.deepEqual(medical.ambulanceTap(first.armedUntil, 3999), { send: true, armedUntil: 0 });
  assert.deepEqual(medical.ambulanceTap(first.armedUntil, 4000), { send: false, armedUntil: 7000 });
});

it('phân công Y tế mở đúng màn cả trong 72 giờ đóng ca, vai trò khác không được chuyển vào', async () => {
  const { staffAssignmentDestination, staffStationScreens } = await import('../src/lib/staffNavigation.mjs');
  assert.ok(staffStationScreens.includes('medical'), 'Chưa đăng ký màn Y tế');
  assert.equal(staffAssignmentDestination({ staff: { accountType: 'MEDICAL' }, raceOps: { canReadMedical: true } }), '/medical');
  assert.equal(staffAssignmentDestination({ staff: { accountType: 'MEDICAL' }, raceOps: { canCloseMedical: true, canReadMedical: true } }), '/medical');
  assert.equal(staffAssignmentDestination({ staff: { accountType: 'WATER_STATION' }, raceOps: { canReadMedical: true } }), '');
});
