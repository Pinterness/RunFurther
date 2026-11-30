// Yêu cầu quên mật khẩu (P19 task 6, không gửi mail): khách chưa đăng nhập gửi email và ghi chú, Super Admin thấy trong
// hàng chờ để xác minh rồi đặt lại mật khẩu. Phản hồi luôn giống nhau dù email có tài khoản hay không, để không ai dò
// được email nào đã đăng ký. Chạy trên MongoDB trong bộ nhớ.
// Lưu ý: route công khai có rate limit 5 lượt / 15 phút mỗi IP, và mọi test trong file dùng chung một IP, nên tổng số
// lượt gọi forgot-password trong file được đếm có chủ ý (xem test cuối).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-password-requests-test-secret';

const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const PasswordResetRequest = require('../src/backend/models/PasswordResetRequest');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_password_requests' });
const { request, createUser } = harness;
let admin, runner;

before(async () => {
  await harness.start();
  admin = await createUser({ role: 'SUPER_ADMIN' });
  runner = await createUser({ fullName: 'Lê Quên Mật Khẩu' });
  await User.updateOne({ _id: runner.id }, { $set: { phone: '0901234567' } });
});
after(harness.stop);

const forgot = body => request('/auth/forgot-password', { method: 'POST', body });
const listRequests = as => request('/admin/platform/password-requests', { as });

test('email có tài khoản hay không đều nhận cùng một phản hồi 202; chỉ email có tài khoản mới được lưu', async () => {
  const unknown = await forgot({ email: 'khong-ai-dung@test.local', note: 'gọi mình nhé' });   // lượt 1
  const known = await forgot({ email: '  ' + runner.email.toUpperCase(), note: '  Số mới 0909 000 111  ' }); // lượt 2
  assert.equal(unknown.status, 202);
  assert.deepEqual(known, unknown);
  assert.match(known.body.message, /quản trị viên/);

  const saved = await PasswordResetRequest.find().lean();
  assert.equal(saved.length, 1);
  assert.equal(String(saved[0].userId), runner.id);
  assert.equal(saved[0].email, runner.email);
  assert.equal(saved[0].note, 'Số mới 0909 000 111');
  assert.equal(saved[0].status, 'OPEN');
});

test('gửi lại khi còn yêu cầu đang mở thì không tạo thêm, chỉ cập nhật ghi chú và đếm số lần', async () => {
  assert.equal((await forgot({ email: runner.email, note: 'Nhờ gọi buổi tối' })).status, 202); // lượt 3
  const saved = await PasswordResetRequest.find({ status: 'OPEN' }).lean();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].note, 'Nhờ gọi buổi tối');
  assert.equal(saved[0].requestCount, 2);
});

test('email sai định dạng hoặc ghi chú quá 500 ký tự thì 400', async () => {
  assert.equal((await forgot({ email: 'khong-phai-email' })).status, 400);                    // lượt 4
  assert.equal((await forgot({ email: runner.email, note: 'x'.repeat(501) })).status, 400);   // lượt 5
});

test('Super Admin thấy hàng chờ kèm họ tên, số điện thoại và trạng thái tài khoản; người khác bị 403', async () => {
  assert.equal((await listRequests(runner)).status, 403);
  const response = await listRequests(admin);
  assert.equal(response.status, 200);
  assert.equal(response.body.requests.length, 1);
  const item = response.body.requests[0];
  assert.equal(item.email, runner.email);
  assert.equal(item.requestCount, 2);
  assert.deepEqual(item.user, { id: runner.id, fullName: 'Lê Quên Mật Khẩu', phone: '0901234567', status: 'ACTIVE', systemRole: 'RUNNER' });
  assert.doesNotMatch(JSON.stringify(response.body), /passwordHash/);
});

test('đặt lại mật khẩu thì yêu cầu đang mở của người đó tự chuyển sang DONE và rời hàng chờ', async () => {
  assert.equal((await request(`/admin/platform/users/${runner.id}/reset-password`, { method: 'POST', as: admin })).status, 200);
  const saved = await PasswordResetRequest.findOne({ userId: runner.id }).lean();
  assert.equal(saved.status, 'DONE');
  assert.equal(String(saved.handledBy), admin.id);
  assert.deepEqual((await listRequests(admin)).body.requests, []);
});

test('Super Admin bỏ qua một yêu cầu thì nó thành DISMISSED; id lạ thì 404, người thường 403', async () => {
  const other = await createUser();
  const created = await PasswordResetRequest.create({ email: other.email, userId: other.id });
  assert.equal((await request(`/admin/platform/password-requests/${created.id}/dismiss`, { method: 'POST', as: other })).status, 403);
  const dismissed = await request(`/admin/platform/password-requests/${created.id}/dismiss`, { method: 'POST', as: admin });
  assert.equal(dismissed.status, 200);
  assert.equal((await PasswordResetRequest.findById(created.id).lean()).status, 'DISMISSED');
  assert.equal((await request('/admin/platform/password-requests/507f1f77bcf86cd799439011/dismiss', { method: 'POST', as: admin })).status, 404);
});

test('quá 5 lượt trong 15 phút từ một IP thì 429', async () => {
  // Năm lượt đã dùng ở các test trên; lượt thứ sáu bị chặn.
  const blocked = await forgot({ email: runner.email });
  assert.equal(blocked.status, 429);
  assert.doesNotMatch(blocked.body.message, /^[\x00-\x7F]*$/, 'thông báo 429 phải là tiếng Việt');
});
