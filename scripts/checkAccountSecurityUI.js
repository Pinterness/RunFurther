// Kiểm giao diện tài khoản an toàn (P19) trên web và API thật ở máy, với database dev local (runfurther_dev).
// Cần chạy trước: npm run dev:api và npm run dev:web. Chạy: node scripts/checkAccountSecurityUI.js
//
// Script tự tạo hai tài khoản thử (một người chạy, một Super Admin) có hậu tố ngẫu nhiên, và xóa chúng khi xong.
// Rào chắn: chỉ chạy khi MONGODB_URI trỏ vào 127.0.0.1 hoặc localhost, không bao giờ ghi vào Atlas.
// Route quên mật khẩu chỉ cho 5 lượt mỗi 15 phút mỗi IP: chạy script quá 5 lần trong 15 phút thì khởi động lại dev:api.
require('dotenv').config();
const { chromium, expect: baseExpect } = require('@playwright/test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../src/backend/models/User');
const Wallet = require('../src/backend/models/Wallet');
const RunnerProfile = require('../src/backend/models/RunnerProfile');
const PasswordResetRequest = require('../src/backend/models/PasswordResetRequest');
const { signAccessToken } = require('../src/backend/services/authToken');

const base = process.env.WEB_TEST_URL || 'http://localhost:3000';
const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';
// Trang dev biên dịch lần đầu khá chậm, nên chờ lâu hơn mặc định 5 giây.
const expect = baseExpect.configure({ timeout: 20000 });
// Chỉ tìm trong nội dung trang: Next.js tự thêm một phần tử role="alert" ngoài <main> để đọc tên trang khi chuyển trang.
const ALERT = '#main-content [role="alert"]';
const STATUS = '#main-content [role="status"]';
const stamp = crypto.randomBytes(4).toString('hex');
const PASSWORD_1 = 'mat-khau-dau-' + stamp;
const PASSWORD_2 = 'mat-khau-hai-' + stamp;
const PASSWORD_3 = 'mat-khau-ba-' + stamp;

async function createAccount({ role, fullName, password }) {
  const user = await User.create({
    email: `p19-${role.toLowerCase()}-${stamp}@test.local`,
    fullName,
    phone: '0900000019',
    passwordHash: await bcrypt.hash(password, 10),
    systemRole: role,
  });
  await Wallet.create({ userId: user._id, balance: 0, currency: 'VND' });
  await RunnerProfile.create({ userId: user._id, dob: new Date('1995-05-05') });
  return user;
}

async function callApi(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(apiBase + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function login(page, email, password) {
  await page.goto(base + '/login', { waitUntil: 'networkidle' });
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
}

async function openWithToken(context, user) {
  const page = await context.newPage();
  await page.goto(base + '/lookup', { waitUntil: 'networkidle' });
  await page.evaluate(({ token, user }) => {
    localStorage.setItem('rf_token', token);
    localStorage.setItem('rf_user', JSON.stringify(user));
  }, { token: signAccessToken(user), user: { id: String(user._id), fullName: user.fullName, email: user.email, systemRole: user.systemRole } });
  return page;
}

// Đổi mật khẩu trong khối Bảo mật của /account.
async function changePassword(page, current, next, confirm = next) {
  await page.locator('#security-current').fill(current);
  await page.locator('#security-new').fill(next);
  await page.locator('#security-confirm').fill(confirm);
  await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
}

(async () => {
  const uri = process.env.MONGODB_URI || '';
  if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(uri)) throw new Error('Chỉ chạy trên database dev ở máy: MONGODB_URI phải trỏ vào 127.0.0.1 hoặc localhost.');
  const health = await fetch(apiBase.replace(/\/api$/, '') + '/health').catch(() => null);
  if (!health?.ok) throw new Error(`API chưa chạy ở ${apiBase}. Chạy npm run dev:api trước.`);
  await mongoose.connect(uri);
  const created = [];
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
  try {
    const runner = await createAccount({ role: 'RUNNER', fullName: 'Người Chạy P19', password: PASSWORD_1 });
    const admin = await createAccount({ role: 'SUPER_ADMIN', fullName: 'Quản Trị P19', password: PASSWORD_1 });
    created.push(runner._id, admin._id);
    const adminToken = signAccessToken(admin);
    const errors = [];
    const watch = page => page.on('pageerror', error => errors.push(error.message));

    // 1. Màn đăng nhập có form quên mật khẩu; gửi xong thấy câu xác nhận, và yêu cầu nằm trong hàng chờ của admin.
    const main = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    watch(main);
    await main.goto(base + '/login', { waitUntil: 'networkidle' });
    await main.getByRole('button', { name: 'Quên mật khẩu?' }).click();
    await main.locator('#forgot-email').fill(runner.email);
    await main.locator('#forgot-note').fill('Gọi giúp mình số 0900000019');
    await main.getByRole('button', { name: 'Gửi yêu cầu' }).click();
    await expect(main.locator(STATUS)).toContainText('quản trị viên sẽ xác minh');
    assert.equal(await PasswordResetRequest.countDocuments({ userId: runner._id, status: 'OPEN' }), 1);

    // 2. Đăng nhập, mở tab thứ hai bằng token đang có, rồi đổi mật khẩu ở khối Bảo mật.
    await login(main, runner.email, PASSWORD_1);
    await expect(main).toHaveURL(/\/account/);
    const otherTab = await openWithToken(await browser.newContext(), runner);
    watch(otherTab);
    await otherTab.goto(base + '/account', { waitUntil: 'networkidle' });
    await expect(otherTab.getByRole('heading', { name: 'Tài khoản & vé' })).toBeVisible();

    await main.getByRole('button', { name: 'Bảo mật' }).click();
    await changePassword(main, 'sai-mat-khau-' + stamp, PASSWORD_2);
    await expect(main.locator(ALERT)).toContainText('Mật khẩu hiện tại không đúng');
    await expect(main).toHaveURL(/\/account/);
    assert.ok(await main.evaluate(() => localStorage.getItem('rf_token')), 'gõ nhầm mật khẩu không được làm mất phiên đăng nhập');
    await changePassword(main, PASSWORD_1, PASSWORD_2, PASSWORD_2 + 'x');
    await expect(main.locator(ALERT)).toContainText('không khớp');
    const tokenBefore = await main.evaluate(() => localStorage.getItem('rf_token'));
    await changePassword(main, PASSWORD_1, PASSWORD_2);
    await expect(main.locator(STATUS)).toContainText('Đã đổi mật khẩu');
    assert.notEqual(await main.evaluate(() => localStorage.getItem('rf_token')), tokenBefore, 'tab đang dùng phải nhận token mới');
    await main.reload({ waitUntil: 'networkidle' });
    await expect(main.getByRole('heading', { name: 'Tài khoản & vé' })).toBeVisible();

    // 3. Tab thứ hai cầm token cũ: request kế tiếp bị 401 và về màn đăng nhập kèm lời giải thích.
    await otherTab.getByRole('button', { name: 'Cập nhật' }).click();
    await expect(otherTab).toHaveURL(/\/login\?next=%2Faccount/);
    await expect(otherTab.locator(STATUS)).toContainText('hết hiệu lực');
    assert.equal(await otherTab.evaluate(() => localStorage.getItem('rf_token')), null);

    // 4. Super Admin đặt lại mật khẩu: đăng nhập bằng mật khẩu tạm thì bị đưa thẳng tới khối Bảo mật, trang khác bị chặn.
    const reset = await callApi(`/admin/platform/users/${runner._id}/reset-password`, { method: 'POST', token: adminToken });
    assert.equal(reset.status, 200);
    await login(main, runner.email, reset.body.temporaryPassword);
    await expect(main).toHaveURL(/\/account#security$/);
    await expect(main.getByRole('heading', { name: 'Đổi mật khẩu để tiếp tục' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Vé của tôi' })).toHaveCount(0);
    await main.goto(base + '/events', { waitUntil: 'networkidle' });
    await expect(main).toHaveURL(/\/account#security$/);
    await changePassword(main, reset.body.temporaryPassword, PASSWORD_3);
    await expect(main.locator(STATUS)).toContainText('Đã đổi mật khẩu');
    await expect(main.getByRole('button', { name: 'Vé của tôi' })).toBeVisible();
    await main.goto(base + '/events', { waitUntil: 'networkidle' });
    await expect(main).toHaveURL(/\/events$/);

    assert.deepEqual(errors, []);
    console.log('PASS: quên mật khẩu gửi được yêu cầu; đổi mật khẩu (sai mật khẩu cũ không bị đăng xuất, xác nhận không khớp, đổi đúng nhận token mới); tab khác cầm token cũ bị đưa về đăng nhập; mật khẩu tạm buộc đổi trước khi vào trang khác.');
  } finally {
    await browser.close();
    if (created.length) {
      await Promise.all([
        User.deleteMany({ _id: { $in: created } }),
        Wallet.deleteMany({ userId: { $in: created } }),
        RunnerProfile.deleteMany({ userId: { $in: created } }),
        PasswordResetRequest.deleteMany({ userId: { $in: created } }),
      ]);
    }
    await mongoose.disconnect();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
