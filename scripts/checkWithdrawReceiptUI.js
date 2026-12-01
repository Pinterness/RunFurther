// Kiểm trên trình duyệt (P26): rút tiền ví và biên lai.
// Khác script nạp ví (dữ liệu mẫu), script này cho trang gọi API thật: app Express chạy với MongoDB replica set trong bộ
// nhớ, nên số dư, tiền giữ, hoàn tiền là kết quả tính thật. Không đụng database dev hay Atlas.
// Cần web đang chạy (npm run dev:web) và Chrome. Chạy: node scripts/checkWithdrawReceiptUI.js
process.env.JWT_SECRET = 'ui-check-withdraw-secret';
process.env.WITHDRAW_RATE_LIMIT = '1000';

const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const Wallet = require('../src/backend/models/Wallet');
const Ledger = require('../src/backend/models/Ledger');

const WEB_URL = process.env.WEB_URL ?? 'http://localhost:3000';
const VIEWPORTS = [1440, 768, 390, 360];
const vnd = (amount) => `${amount.toLocaleString('vi-VN')}đ`;

async function startBackend() {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('runfurther_ui_withdraw'));
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  return { replSet, server, base: `http://127.0.0.1:${server.address().port}` };
}

async function createUser(fullName, systemRole, balance) {
  const user = await User.create({ fullName, email: `${systemRole.toLowerCase()}-${Date.now()}@ui.local`, passwordHash: 'unused', systemRole });
  await Wallet.create({ userId: user._id, balance, currency: 'VND' });
  const token = jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  return { id: String(user._id), token, user: { id: String(user._id), fullName, email: user.email, systemRole } };
}

// Mọi request tới /api của trang web được chuyển sang backend trong bộ nhớ, giữ nguyên method, header và body.
async function proxyApi(page, base) {
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice(url.pathname.indexOf('/api'));
    const headers = { ...request.headers() };
    delete headers.host;
    const response = await fetch(base + path + url.search, { method: request.method(), headers, body: request.postData() ?? undefined });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
  });
}

async function signedInPage(browser, base, account) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('rf_token', token);
    localStorage.setItem('rf_user', JSON.stringify(user));
  }, account);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (error) => page.errors.push(error.message));
  await proxyApi(page, base);
  return page;
}

// Không tràn ngang ở mọi khổ màn hình; lưu ảnh khổ hẹp nhất và khổ máy tính.
async function checkViewports(page, label) {
  await page.screenshot({ path: `artifacts/${label}-desktop.png`, fullPage: true });
  for (const width of VIEWPORTS) {
    await page.setViewportSize({ width, height: 900 });
    const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(overflows, false, `${label} tràn ngang ở ${width}px`);
  }
  await page.screenshot({ path: `artifacts/${label}-mobile.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function ledgerMatches(account, startingBalance) {
  const wallet = await Wallet.findOne({ userId: account.id }).lean();
  const entries = await Ledger.find({ walletId: wallet._id }).lean();
  const net = entries.reduce((sum, entry) => sum + (entry.type === 'CREDIT' ? entry.amount : -entry.amount), 0);
  assert.equal(wallet.balance, startingBalance + net, 'số dư phải bằng số dư đầu + CREDIT − DEBIT');
  return wallet.balance;
}

const balanceCard = (page) => page.locator('.balance-card strong');

async function submitWithdrawal(page, amount) {
  const panel = page.getByRole('region', { name: 'Rút tiền về ngân hàng' });
  await panel.getByLabel('Số tiền rút (đ)').fill(String(amount));
  await panel.getByLabel('Ngân hàng nhận').fill('Vietcombank');
  await panel.getByLabel('Số tài khoản').fill('0123456789');
  await panel.getByLabel('Tên chủ tài khoản').fill('NGUYEN VAN RUT');
  await panel.getByRole('button', { name: 'Gửi yêu cầu rút tiền' }).click();
  await expect(panel.getByRole('article', { name: 'Yêu cầu rút đang mở' })).toContainText(vnd(amount));
  await expect(panel.getByRole('article', { name: 'Yêu cầu rút đang mở' })).toContainText('••••6789');
  return panel;
}

async function decide(admin, button, field, value) {
  await admin.goto(`${WEB_URL}/admin/withdrawals`);
  const card = admin.locator('.withdraw-card').first();
  // Lúc còn chờ, số tài khoản bị che; đủ số chỉ hiện sau khi nhận xử lý.
  await expect(card).toContainText('••••6789');
  await card.getByRole('button', { name: button }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByLabel(field).fill(value);
  await dialog.getByRole('button', { name: button === 'Đã chuyển' ? 'Lưu: đã chuyển' : 'Từ chối và hoàn tiền' }).click();
  await expect(admin.getByRole('status')).toContainText(button === 'Đã chuyển' ? 'Đã ghi nhận chuyển' : 'Đã từ chối');
}

async function withdrawScenario(browser, base) {
  const runnerAccount = await createUser('Nguyễn Văn Rút', 'RUNNER', 300_000);
  const adminAccount = await createUser('Quản trị viên', 'SUPER_ADMIN', 0);
  const runner = await signedInPage(browser, base, runnerAccount);
  const admin = await signedInPage(browser, base, adminAccount);

  // 1. Gửi yêu cầu 100.000đ: tiền bị giữ ngay, số dư còn 200.000đ.
  await runner.goto(`${WEB_URL}/account/wallet`);
  await expect(balanceCard(runner)).toHaveText(vnd(300_000));
  await submitWithdrawal(runner, 100_000);
  await expect(balanceCard(runner)).toHaveText(vnd(200_000));
  await checkViewports(runner, 'withdraw-pending');

  // 2. Super Admin từ chối: tiền về lại ví, người dùng thấy lý do.
  await admin.goto(`${WEB_URL}/admin`);
  await expect(admin.getByRole('link', { name: 'Rút tiền ví' })).toBeVisible();
  await admin.getByRole('link', { name: 'Rút tiền ví' }).click();
  await expect(admin).toHaveURL(/\/admin\/withdrawals$/);
  await checkViewports(admin, 'withdraw-admin-queue');
  await decide(admin, 'Từ chối', 'Lý do từ chối (người dùng sẽ thấy)', 'Tên chủ tài khoản không khớp hồ sơ.');
  await runner.reload();
  await expect(balanceCard(runner)).toHaveText(vnd(300_000));
  await expect(runner.locator('.withdraw-row[data-status="REJECTED"]')).toContainText('Tên chủ tài khoản không khớp hồ sơ.');
  assert.equal(await ledgerMatches(runnerAccount, 300_000), 300_000);

  // 3. Gửi lại 120.000đ rồi tự hủy: tiền về lại ví.
  await submitWithdrawal(runner, 120_000);
  await runner.getByRole('button', { name: 'Hủy yêu cầu' }).click();
  await runner.getByRole('dialog').getByRole('button', { name: 'Hủy yêu cầu' }).click();
  await expect(runner.getByRole('status').filter({ hasText: 'Đã hủy yêu cầu' })).toBeVisible();
  await expect(balanceCard(runner)).toHaveText(vnd(300_000));
  assert.equal(await ledgerMatches(runnerAccount, 300_000), 300_000);

  // 4. Gửi 150.000đ. Super Admin bấm "Nhận xử lý" trước: lúc đó mới thấy đủ số tài khoản, người dùng thấy "đang chuyển
  //    khoản" và mất nút hủy. Rồi admin bấm "Đã chuyển" kèm mã giao dịch: tiền không về lại, lịch sử có mã giao dịch.
  await submitWithdrawal(runner, 150_000);
  await admin.goto(`${WEB_URL}/admin/withdrawals`);
  const waiting = admin.locator('.withdraw-card').first();
  await expect(waiting).toContainText('••••6789');
  await expect(waiting.getByRole('button', { name: 'Đã chuyển' })).toHaveCount(0);
  await waiting.getByRole('button', { name: 'Nhận xử lý' }).click();
  await expect(admin.getByRole('status')).toContainText('Đã nhận xử lý');
  const claimed = admin.locator('.withdraw-card[data-status="PROCESSING"]').first();
  await expect(claimed).toContainText('0123456789');
  await expect(claimed).toContainText('Nhận xử lý');
  await checkViewports(admin, 'withdraw-admin-processing');
  await runner.reload();
  await expect(runner.getByRole('article', { name: 'Yêu cầu rút đang mở' })).toContainText('Super Admin đang chuyển khoản');
  await expect(runner.getByRole('button', { name: 'Hủy yêu cầu' })).toHaveCount(0);
  await checkViewports(runner, 'withdraw-processing');
  // Từ chối một yêu cầu đang chuyển phải xác nhận "chưa chuyển khoản", nếu không nút lưu bị khóa.
  await claimed.getByRole('button', { name: 'Từ chối' }).click();
  const rejectDialog = admin.getByRole('dialog');
  await rejectDialog.getByLabel('Lý do từ chối (người dùng sẽ thấy)').fill('Thử hộp xác nhận.');
  await expect(rejectDialog.getByRole('button', { name: 'Từ chối và hoàn tiền' })).toBeDisabled();
  await rejectDialog.getByLabel('Tôi chưa chuyển khoản cho yêu cầu này').check();
  await expect(rejectDialog.getByRole('button', { name: 'Từ chối và hoàn tiền' })).toBeEnabled();
  await rejectDialog.getByRole('button', { name: 'Đóng' }).click();
  await claimed.getByRole('button', { name: 'Đã chuyển' }).click();
  await admin.getByRole('dialog').getByLabel('Mã giao dịch ngân hàng').fill('FT26335999001');
  await admin.getByRole('dialog').getByRole('button', { name: 'Lưu: đã chuyển' }).click();
  await expect(admin.getByRole('status')).toContainText('Đã ghi nhận chuyển');
  await admin.getByRole('button', { name: 'Đã chuyển', exact: true }).click();
  await expect(admin.locator('.withdraw-card').first()).toContainText('FT26335999001');
  await runner.reload();
  await expect(balanceCard(runner)).toHaveText(vnd(150_000));
  await expect(runner.locator('.withdraw-row[data-status="PAID"]')).toContainText('FT26335999001');
  await expect(runner.getByText('Giữ tiền rút về ngân hàng').first()).toBeVisible();
  await checkViewports(runner, 'withdraw-history');
  assert.equal(await ledgerMatches(runnerAccount, 300_000), 150_000);

  // 5. Admin đang mở hộp "Từ chối" thì người dùng tự hủy: admin nhận báo đã xử lý, thẻ cũ biến khỏi hàng chờ.
  await runner.goto(`${WEB_URL}/account/wallet`);
  await submitWithdrawal(runner, 50_000);
  await admin.goto(`${WEB_URL}/admin/withdrawals`);
  await admin.locator('.withdraw-card').first().getByRole('button', { name: 'Từ chối' }).click();
  await admin.getByRole('dialog').getByLabel('Lý do từ chối (người dùng sẽ thấy)').fill('Thử bấm sau khi người dùng đã hủy.');
  await runner.getByRole('button', { name: 'Hủy yêu cầu' }).click();
  await runner.getByRole('dialog').getByRole('button', { name: 'Hủy yêu cầu' }).click();
  await expect(balanceCard(runner)).toHaveText(vnd(150_000));
  await admin.getByRole('dialog').getByRole('button', { name: 'Từ chối và hoàn tiền' }).click();
  await expect(admin.getByRole('dialog').getByRole('alert')).toContainText('đã được xử lý');
  await admin.getByRole('dialog').getByRole('button', { name: 'Đóng' }).click();
  await expect(admin.getByText('Không có yêu cầu nào chờ nhận xử lý.')).toBeVisible();
  await admin.getByRole('button', { name: 'Người dùng hủy' }).click();
  await expect(admin.locator('.withdraw-card').first()).toContainText('Người dùng tự hủy');
  assert.equal(await ledgerMatches(runnerAccount, 300_000), 150_000);

  // 6. Tài khoản người rút bị khóa sau khi gửi: thẻ của admin cảnh báo, không có "Nhận xử lý", chỉ từ chối để tiền về ví.
  const lockedAccount = await createUser('Người Bị Khóa', 'RUNNER', 100_000);
  const sent = await fetch(`${base}/api/withdrawals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lockedAccount.token}` },
    body: JSON.stringify({ amount: 60_000, bank: { name: 'Vietcombank', accountNumber: '9988776655', accountName: 'NGUOI BI KHOA' } }),
  });
  assert.equal(sent.status, 201);
  await User.updateOne({ _id: lockedAccount.id }, { $set: { status: 'BANNED' } });
  await admin.goto(`${WEB_URL}/admin/withdrawals`);
  const lockedCard = admin.locator('.withdraw-card', { hasText: 'Người Bị Khóa' });
  await expect(lockedCard.getByRole('note')).toContainText('đang bị khóa');
  await expect(lockedCard.getByRole('button', { name: 'Nhận xử lý' })).toHaveCount(0);
  await lockedCard.getByRole('button', { name: 'Từ chối' }).click();
  await admin.getByRole('dialog').getByLabel('Lý do từ chối (người dùng sẽ thấy)').fill('Tài khoản đang bị khóa.');
  await admin.getByRole('dialog').getByRole('button', { name: 'Từ chối và hoàn tiền' }).click();
  await expect(admin.getByRole('status')).toContainText('Đã từ chối');
  assert.equal(await ledgerMatches(lockedAccount, 100_000), 100_000);

  assert.deepEqual([...runner.errors, ...admin.errors], []);
}

// Dữ liệu cho biên lai: một đơn vé đã trả bằng chuyển khoản (SePay xác nhận) và một lệnh nạp ví đã duyệt.
async function seedPaidOrders(account) {
  const Event = require('../src/backend/models/Event');
  const EventCategory = require('../src/backend/models/EventCategory');
  const Booking = require('../src/backend/models/Booking');
  const Registration = require('../src/backend/models/Registration');
  const PaymentRequest = require('../src/backend/models/PaymentRequest');
  const event = await Event.create({
    slug: 'giai-ban-dao-son-tra-ui', name: 'Giải Bán Đảo Sơn Trà', status: 'REGISTRATION_OPEN', location: { city: 'Đà Nẵng', venue: 'Bãi Bụt' },
    dateInfo: { raceDate: new Date('2030-05-01T00:00:00Z'), registrationStart: new Date('2030-01-01T00:00:00Z'), registrationEnd: new Date('2030-04-01T00:00:00Z') },
  });
  const category = await EventCategory.create({ eventId: event._id, code: '21K', name: 'Bán marathon 21 km', distance: 21, price: 500_000, quotaTotal: 100 });
  const booking = await Booking.create({
    orderCode: 'RUNUIBIENLAI01', userId: account.id, eventId: event._id, categoryId: category._id,
    runnerInfo: { fullName: 'Nguyễn Văn Rút', email: 'rut@ui.local', phone: '0905000111' }, addons: { photoPackage: true, pastaParty: false },
    price: 500_000, totalAmount: 650_000, pointsDiscount: 20_000, finalAmount: 630_000, paymentMethod: 'VIETQR', status: 'PAID', expiresAt: new Date(),
  });
  await Registration.create({
    userId: account.id, eventId: event._id, categoryId: category._id, bibNumber: '21K-0042', qrToken: 'qr-ui-bien-lai', status: 'CONFIRMED',
    runnerProfile: { fullName: 'Nguyễn Văn Rút', email: 'rut@ui.local', phone: '0905000111' },
    payment: { bookingId: booking._id, transactionId: 'FT26335777001', paymentMethod: 'VIETQR', paidAmount: 630_000 },
  });
  await PaymentRequest.create({ userId: account.id, bookingId: booking._id, kind: 'BOOKING', amount: 630_000, status: 'APPROVED', requestKey: `BOOKING-${booking._id}`, bankReference: 'FT26335777001', confirmationSource: 'SEPAY', reviewedAt: new Date() });
  await PaymentRequest.create({ userId: account.id, kind: 'TOPUP', amount: 200_000, status: 'APPROVED', requestKey: `TOPUP-${account.id}-ui`, transferCode: 'NAPUIBL2345', bankReference: 'FT26335888002', receivedAmount: 200_000, reviewedAt: new Date() });
  return booking;
}

// Tờ biên lai khi in ra PDF phải nằm gọn trong một trang A4.
async function checkPrintsOnOnePage(page, label) {
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.receipt-toolbar')).toBeHidden();
  const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
  fs.writeFileSync(`artifacts/${label}.pdf`, pdf);
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  assert.equal(pages, 1, `${label} in ra ${pages} trang`);
  await page.emulateMedia({ media: 'screen' });
}

async function receiptScenario(browser, base) {
  const ownerAccount = await createUser('Nguyễn Văn Rút', 'RUNNER', 0);
  const strangerAccount = await createUser('Người lạ', 'RUNNER', 0);
  const booking = await seedPaidOrders(ownerAccount);
  const owner = await signedInPage(browser, base, ownerAccount);

  // Biên lai đơn vé: mở từ "Vé của tôi".
  await owner.goto(`${WEB_URL}/account`);
  await owner.locator('.runner-ticket', { hasText: 'Giải Bán Đảo Sơn Trà' }).getByRole('link', { name: 'Biên lai' }).click();
  await expect(owner).toHaveURL(new RegExp(`/receipts/booking/${booking._id}$`));
  const sheet = owner.getByRole('article', { name: 'Biên lai thanh toán vé' });
  for (const text of ['BL-RUNUIBIENLAI01', 'Giải Bán Đảo Sơn Trà', 'Bán marathon 21 km', 'Dịch vụ thêm: Gói ảnh', vnd(150_000), '−' + vnd(20_000), vnd(630_000), 'FT26335777001', 'tự xác nhận qua SePay']) {
    await expect(sheet).toContainText(text);
  }
  await expect(owner).toHaveTitle(/BL-RUNUIBIENLAI01/);
  await checkViewports(owner, 'receipt-booking');
  await checkPrintsOnOnePage(owner, 'receipt-booking');

  // Biên lai nạp ví: mở từ lịch sử ở trang ví.
  await owner.goto(`${WEB_URL}/account/wallet`);
  await owner.getByRole('link', { name: 'Biên lai' }).click();
  const topupSheet = owner.getByRole('article', { name: 'Biên lai nạp ví' });
  await expect(topupSheet).toContainText('BL-NAPUIBL2345');
  await expect(topupSheet).toContainText(vnd(200_000));
  await checkPrintsOnOnePage(owner, 'receipt-topup');

  // Người khác mở đúng đường dẫn đó thì chỉ thấy thông báo không xem được, không lộ nội dung.
  const stranger = await signedInPage(browser, base, strangerAccount);
  await stranger.goto(`${WEB_URL}/receipts/booking/${booking._id}`);
  await expect(stranger.getByRole('heading', { name: 'Không xem được biên lai này' })).toBeVisible();
  await expect(stranger.locator('body')).not.toContainText('FT26335777001');

  assert.deepEqual([...owner.errors, ...stranger.errors], []);
}

const SCENARIOS = [withdrawScenario, receiptScenario];

(async () => {
  const backend = await startBackend();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    fs.mkdirSync('artifacts', { recursive: true });
    for (const scenario of SCENARIOS) await scenario(browser, backend.base);
    console.log(`PASS: ${SCENARIOS.map((scenario) => scenario.name).join(', ')}. API thật trên MongoDB trong bộ nhớ.`);
  } finally {
    await browser.close();
    await new Promise((resolve) => backend.server.close(resolve));
    await mongoose.disconnect();
    await backend.replSet.stop();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
