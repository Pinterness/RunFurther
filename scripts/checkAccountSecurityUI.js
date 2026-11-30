// Kiểm giao diện tài khoản an toàn (P19) trên web và API thật ở máy, với database dev local (runfurther_dev).
// Cần chạy trước: npm run dev:api và npm run dev:web. Chạy: node scripts/checkAccountSecurityUI.js
//
// Script tự tạo hai tài khoản thử (một người chạy, một Super Admin) có hậu tố ngẫu nhiên, và xóa chúng khi xong.
// Rào chắn: chỉ chạy khi MONGODB_URI trỏ vào 127.0.0.1 hoặc localhost, không bao giờ ghi vào Atlas.
// Route quên mật khẩu chỉ cho 5 lượt mỗi 15 phút mỗi IP: chạy script quá 5 lần trong 15 phút thì khởi động lại dev:api.
// /api/auth chung trần 30 lượt mỗi phút: script tự giãn nhịp (paceAuth) nhưng chỉ biết lượt của chính nó, nên hai lần
// chạy liền nhau phải cách nhau ít nhất 1 phút.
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
    // Đếm request tới /api/auth: route này chung một rate limit 30 lượt/phút mỗi IP, nên script phải ở dưới mức đó.
    const authCalls = [];
    const watch = page => {
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (request.url().includes('/api/auth/')) { authCalls.push(Date.now()); if (process.env.DEBUG_AUTH) console.log('AUTH', request.method(), new URL(request.url()).pathname, new URL(page.url()).pathname); } });
      page.on('response', response => { if (response.status() === 429) errors.push('429 ở ' + response.url()); });
    };
    // Ở next dev, React StrictMode chạy effect hai lần nên mỗi lần /account tải gọi /auth/me hai lần; cả script chạm sát
    // 30 lượt/phút. Trước mỗi bước nặng, chờ tới khi 60 giây gần nhất còn dưới 20 lượt.
    const paceAuth = async () => {
      while (authCalls.filter(time => time > Date.now() - 60000).length >= 20) await new Promise(resolve => setTimeout(resolve, 1000));
    };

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
    await otherTab.goto(base + '/account#community', { waitUntil: 'networkidle' });
    await expect(otherTab.getByRole('heading', { name: 'Tài khoản & vé' })).toBeVisible();

    await main.getByRole('button', { name: 'Bảo mật' }).click();
    await changePassword(main, 'sai-mat-khau-' + stamp, PASSWORD_2);
    await expect(main.locator(ALERT)).toContainText('Mật khẩu hiện tại không đúng');
    await expect(main).toHaveURL(/\/account/);
    assert.ok(await main.evaluate(() => localStorage.getItem('rf_token')), 'gõ nhầm mật khẩu không được làm mất phiên đăng nhập');
    await changePassword(main, PASSWORD_1, '1234567');
    await expect(main.locator(ALERT)).toContainText('ít nhất 8 ký tự');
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
    // next giữ cả #community, để đăng nhập lại xong về đúng tab đang dùng.
    await expect(otherTab).toHaveURL(/\/login\?next=%2Faccount%23community$/);
    await expect(otherTab.locator(STATUS)).toContainText('hết hiệu lực');
    assert.equal(await otherTab.evaluate(() => localStorage.getItem('rf_token')), null);

    await paceAuth();
    // 4. Super Admin đặt lại mật khẩu: đăng nhập bằng mật khẩu tạm thì bị đưa thẳng tới khối Bảo mật, trang khác bị chặn.
    const reset = await callApi(`/admin/platform/users/${runner._id}/reset-password`, { method: 'POST', token: adminToken });
    assert.equal(reset.status, 200);
    await login(main, runner.email, reset.body.temporaryPassword);
    await expect(main).toHaveURL(/\/account#security$/);
    await expect(main.getByRole('heading', { name: 'Đổi mật khẩu để tiếp tục' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Vé của tôi' })).toHaveCount(0);
    // Server trả 403 cho mọi API khác: khung Hỗ trợ không được vì thế mà gửi lại liên tục (chuyên gia đo được 785 lượt/3 giây).
    let ticketCalls = 0;
    const countTickets = request => { if (request.url().includes('/api/support/tickets')) ticketCalls += 1; };
    main.on('request', countTickets);
    await main.getByRole('button', { name: 'Mở hỗ trợ RunFurther' }).click();
    await main.getByRole('button', { name: 'Nhân viên hỗ trợ' }).click();
    await main.waitForTimeout(2000);
    main.off('request', countTickets);
    assert.ok(ticketCalls <= 3, `khung Hỗ trợ gửi ${ticketCalls} request trong 2 giây`);
    await main.getByRole('button', { name: 'Đóng hỗ trợ', exact: true }).click();
    await main.goto(base + '/events', { waitUntil: 'networkidle' });
    await expect(main).toHaveURL(/\/account#security$/);
    await changePassword(main, reset.body.temporaryPassword, PASSWORD_3);
    await expect(main.locator(STATUS)).toContainText('Đã đổi mật khẩu');
    await expect(main.getByRole('button', { name: 'Vé của tôi' })).toBeVisible();
    await main.goto(base + '/events', { waitUntil: 'networkidle' });
    await expect(main).toHaveURL(/\/events$/);

    await paceAuth();
    // 5. Super Admin mở tab Người dùng: hàng chờ quên mật khẩu, tìm tài khoản, không có nút thao tác với chính mình.
    // Yêu cầu ghi thẳng vào DB, không đi qua route công khai, để không tốn lượt rate limit 5 lượt / 15 phút.
    await PasswordResetRequest.create({ userId: runner._id, email: runner.email, note: 'Gọi lúc 8 giờ tối' });
    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await adminContext.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    const adminPage = await openWithToken(adminContext, admin);
    watch(adminPage);
    await adminPage.goto(base + '/admin', { waitUntil: 'networkidle' });
    await adminPage.getByRole('button', { name: 'Người dùng', exact: true }).click();
    const queue = adminPage.getByRole('region', { name: 'Yêu cầu quên mật khẩu' });
    await expect(queue).toContainText(runner.email);
    await expect(queue).toContainText('Gọi lúc 8 giờ tối');
    const search = async text => {
      await adminPage.getByLabel('Tìm theo email hoặc họ tên').fill(text);
      await adminPage.getByRole('button', { name: 'Tìm', exact: true }).click();
    };
    await search(admin.email);
    const selfRow = adminPage.getByRole('row', { name: new RegExp(admin.email) });
    await expect(selfRow).toContainText('Super Admin');
    await expect(adminPage.locator('.user-admin-table tbody tr')).toHaveCount(1);
    await expect(selfRow.getByRole('button')).toHaveCount(0);

    await paceAuth();
    // 6. Khóa người chạy kèm lý do (nút xác nhận chỉ bật khi đã có lý do); tab của người đó bị đưa về đăng nhập.
    await search(runner.email);
    const row = adminPage.getByRole('row', { name: new RegExp(runner.email) });
    await expect(row).toContainText('Hoạt động');
    await row.getByRole('button', { name: 'Khóa' }).click();
    let dialog = adminPage.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Khóa tài khoản' })).toBeDisabled();
    await dialog.getByLabel('Lý do').fill('Đăng tin bán BIB lừa đảo');
    await dialog.getByRole('button', { name: 'Khóa tài khoản' }).click();
    await expect(row).toContainText('Đã khóa');
    await expect.poll(() => adminPage.evaluate(() => document.activeElement?.textContent)).toBe('Mở khóa');
    await expect(row).toContainText('Đăng tin bán BIB lừa đảo');
    const lockedResponse = main.waitForResponse(response => response.url().endsWith('/api/auth/me'));
    await main.goto(base + '/account', { waitUntil: 'networkidle' });
    const locked = await lockedResponse;
    // Body của phản hồi này không đọc được vì trang đã chuyển sang /login; câu "bị khóa" ở màn đăng nhập là message server
    // trả kèm mã AUTH_ACCOUNT_LOCKED (lib/clientApi.js chuyển nó sang).
    assert.equal(locked.status(), 401, 'request kế tiếp của người bị khóa phải bị 401');
    await expect(main).toHaveURL(/\/login\?next=%2Faccount/);
    await expect(main.locator(STATUS)).toContainText('bị khóa');
    await login(main, runner.email, PASSWORD_3);
    await expect(main.locator(ALERT)).toContainText('bị khóa');

    await paceAuth();
    // 7. Mở khóa, rồi đặt lại mật khẩu ngay từ hàng chờ: mật khẩu tạm hiện một lần, có nút Sao chép, đóng là mất.
    await row.getByRole('button', { name: 'Mở khóa' }).click();
    dialog = adminPage.getByRole('dialog');
    await dialog.getByLabel('Lý do').fill('Đã xác minh qua điện thoại');
    await dialog.getByRole('button', { name: 'Mở khóa tài khoản' }).click();
    await expect(row).toContainText('Hoạt động');
    await queue.getByRole('button', { name: 'Đặt lại mật khẩu' }).click();
    dialog = adminPage.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Đặt lại mật khẩu' }).click();
    const shown = dialog.locator('#temporary-password');
    await expect(shown).toHaveText(/^[A-Za-z0-9_-]{12}$/);
    const temporary = await shown.textContent();
    await dialog.getByRole('button', { name: 'Sao chép' }).click();
    await expect(dialog.getByRole('button', { name: 'Đã sao chép' })).toBeVisible();
    assert.equal(await adminPage.evaluate(() => navigator.clipboard.readText()), temporary);
    await dialog.getByRole('button', { name: 'Xong' }).click();
    await expect(adminPage.locator('#temporary-password')).toHaveCount(0);
    assert.ok(!(await adminPage.content()).includes(temporary), 'đóng hộp thoại thì mật khẩu tạm không còn trên trang');
    await expect(queue).toContainText('Không có yêu cầu nào đang chờ');

    await paceAuth();
    // 8. Người chạy đăng nhập bằng mật khẩu tạm admin vừa báo thì bị buộc đổi.
    await login(main, runner.email, temporary);
    await expect(main).toHaveURL(/\/account#security$/);
    await expect(main.getByRole('heading', { name: 'Đổi mật khẩu để tiếp tục' })).toBeVisible();
    // Sửa tay cờ trong rf_user cũng không lách được: server trả 403 AUTH_PASSWORD_CHANGE_REQUIRED và trang quay về Bảo mật.
    await main.evaluate(() => localStorage.setItem('rf_user', JSON.stringify({ ...JSON.parse(localStorage.getItem('rf_user')), mustChangePassword: false })));
    await main.goto(base + '/account/wallet', { waitUntil: 'networkidle' });
    await expect(main).toHaveURL(/\/account#security$/);

    await paceAuth();
    // 9. Tìm hai lần liên tiếp mà kết quả lần đầu về sau: bảng phải giữ kết quả của lần tìm sau cùng.
    const slowPage = await openWithToken(adminContext, admin);
    watch(slowPage);
    let releaseFirst, held = false;
    const firstHeld = new Promise(resolve => { releaseFirst = resolve; });
    await slowPage.route('**/api/admin/platform/users?*', async route => {
      if (new URL(route.request().url()).searchParams.get('q') === admin.email) { held = true; await firstHeld; }
      await route.continue();
    });
    await slowPage.goto(base + '/admin', { waitUntil: 'networkidle' });
    await slowPage.getByRole('button', { name: 'Người dùng', exact: true }).click();
    await expect(slowPage.locator('.user-admin-table tbody tr').first()).toBeVisible();
    const slowSearch = async text => {
      await slowPage.getByLabel('Tìm theo email hoặc họ tên').fill(text);
      await slowPage.getByLabel('Tìm theo email hoặc họ tên').press('Enter');
    };
    await slowSearch(admin.email);
    await expect.poll(() => held).toBe(true);
    await slowSearch(runner.email);
    await expect(slowPage.getByRole('row', { name: new RegExp(runner.email) })).toBeVisible();
    releaseFirst();
    await slowPage.waitForTimeout(800);
    await expect(slowPage.locator('.user-admin-table tbody tr')).toHaveCount(1);
    await expect(slowPage.getByRole('row', { name: new RegExp(runner.email) })).toBeVisible();
    await slowPage.close();

    // 10. Khổ điện thoại: tab Người dùng không làm cả trang cuộn ngang (bảng cuộn trong khung riêng).
    await adminPage.setViewportSize({ width: 390, height: 844 });
    const overflow = await adminPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await search(runner.email);
    const actionBox = await adminPage.getByRole('row', { name: new RegExp(runner.email) }).getByRole('button', { name: 'Khóa' }).boundingBox();
    assert.ok(actionBox && actionBox.x >= 0 && actionBox.x + actionBox.width <= 390, `nút Khóa nằm ngoài màn hình 390px: ${JSON.stringify(actionBox)}`);
    assert.ok(overflow <= 0, `tab Người dùng cuộn ngang ${overflow}px ở 390px`);

    console.log(`Số request /api/auth: ${authCalls.length}, nhiều nhất trong 60 giây: ${Math.max(...authCalls.map(t => authCalls.filter(u => u >= t && u < t + 60000).length))}`);
    assert.deepEqual(errors, []);
    console.log('PASS: quên mật khẩu gửi được yêu cầu; đổi mật khẩu (sai mật khẩu cũ không bị đăng xuất, xác nhận không khớp, đổi đúng nhận token mới); tab khác cầm token cũ bị đưa về đăng nhập; mật khẩu tạm buộc đổi trước khi vào trang khác; Super Admin thấy hàng chờ, tìm tài khoản, không thao tác được với chính mình, khóa có lý do làm người đang dùng bị đưa về đăng nhập, mở khóa, đặt lại mật khẩu từ hàng chờ hiện mật khẩu tạm một lần có nút Sao chép; 390px không cuộn ngang.');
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
