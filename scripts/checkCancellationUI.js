// Kiểm trên trình duyệt (P24): hủy vé và hoàn tiền vào ví.
// Trang gọi API thật: app Express chạy với MongoDB replica set trong bộ nhớ, lắng nghe ở cổng 5000 để cả trang render
// phía server (trang giải) lẫn request từ trình duyệt đều vào đây. Không đụng database dev hay Atlas.
// Cần web đang chạy (npm run dev:web), cổng 5000 còn trống (tắt dev:api), và Chrome. Chạy: node scripts/checkCancellationUI.js
process.env.JWT_SECRET = 'ui-check-cancellation-secret';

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
const Booking = require('../src/backend/models/Booking');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const SepayReceipt = require('../src/backend/models/SepayReceipt');

const WEB_URL = process.env.WEB_URL ?? 'http://localhost:3000';
const API_PORT = 5000;
const DAY = 86400000;
const VIEWPORTS = [1440, 768, 390, 360];
const vnd = (amount) => `${amount.toLocaleString('vi-VN')}đ`;
const runnerInfo = { fullName: 'Lê Thu Hà', email: 'thuha@ui.local', phone: '0900111222', birthday: '1994-03-08', nationality: 'Việt Nam' };
let seq = 0;

async function startBackend() {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('runfurther_ui_cancellation'));
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  const server = app.listen(API_PORT, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', (error) => reject(error.code === 'EADDRINUSE'
      ? new Error(`Cổng ${API_PORT} đang bận. Tắt npm run dev:api trước khi chạy script này.`) : error));
  });
  return { replSet, server, base: `http://127.0.0.1:${API_PORT}` };
}

async function createUser(fullName, systemRole = 'RUNNER', balance = 0) {
  seq += 1;
  const user = await User.create({ fullName, email: `ui-cancel-${seq}@ui.local`, passwordHash: 'unused', systemRole });
  await Wallet.create({ userId: user._id, balance, currency: 'VND' });
  const token = jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  return { id: String(user._id), token, user: { id: String(user._id), fullName, email: user.email, systemRole } };
}

// Giải đang mở bán, chủ giải đã được duyệt, một cự ly 21K giá 100.000đ, ngày chạy sau 30 ngày.
async function openEvent(name) {
  seq += 1;
  const owner = await createUser('Chủ giải ' + name);
  const org = await Organization.create({ name: 'BTC ' + name, slug: 'btc-ui-' + seq, ownerId: owner.id });
  await OrganizerApplication.create({ userId: owner.id, organizationName: 'BTC ' + name, phone: '0900000000', description: 'Thử giao diện', status: 'APPROVED' });
  const event = await Event.create({
    slug: 'giai-ui-huy-' + seq, name, createdBy: owner.id, organizerId: org._id, status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + 10 * DAY), raceDate: new Date(Date.now() + 30 * DAY) },
    location: { city: 'Huế', venue: 'Kinh thành Huế' },
    bankAccountInfo: { bankBin: '970422', bankName: 'MBBank', accountNo: '123456789', accountName: 'BTC HUE' },
  });
  const category = await EventCategory.create({ eventId: event._id, code: '21K', name: 'Bán marathon', distance: 21, price: 100000, quotaTotal: 100 });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'UIOWNER' + seq, createdBy: owner.id });
  return { owner, event, category };
}

// Gọi API thật từ phía script (không qua giao diện) để dựng dữ liệu.
async function call(base, account, path, method = 'GET', body) {
  const response = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + account.token }, body: body && JSON.stringify(body) });
  const data = await response.json();
  assert.ok(response.ok, `${method} ${path} → ${response.status} ${JSON.stringify(data)}`);
  return data;
}
async function hold(base, account, f, paymentMethod = 'WALLET') {
  return (await call(base, account, '/bookings/hold', 'POST', { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod })).booking._id;
}
async function buyWithWallet(base, account, f) {
  const bookingId = await hold(base, account, f);
  await call(base, account, '/bookings/' + bookingId + '/confirm', 'POST', { paymentMethod: 'WALLET' });
  return bookingId;
}
async function buyWithTransfer(base, account, f) {
  const bookingId = await hold(base, account, f, 'VIETQR');
  const sent = await call(base, account, '/bookings/' + bookingId + '/confirm', 'POST', { paymentMethod: 'VIETQR' });
  await call(base, f.owner, '/admin/events/' + f.event._id + '/payments/' + sent.paymentRequest._id + '/review', 'POST', { status: 'APPROVED', bankReference: 'FTUI' + (++seq) + Date.now() });
  return bookingId;
}
const balanceOf = async (account) => (await Wallet.findOne({ userId: account.id }).lean());

// Mọi request /api của trình duyệt được chuyển sang backend trong bộ nhớ, giữ nguyên method, header và body.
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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

// Không tràn ngang ở mọi khổ; lưu ảnh khổ máy tính và khổ điện thoại 390px.
async function checkViewports(page, label, { fullPage = true } = {}) {
  await page.screenshot({ path: `artifacts/${label}-desktop.png`, fullPage, animations: 'disabled' });
  for (const width of VIEWPORTS) {
    await page.setViewportSize({ width, height: 900 });
    // Tràn thì nêu tên các phần tử vượt mép phải, để biết sửa CSS ở đâu.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth
      ? [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > window.innerWidth + 1)
        .slice(0, 5).map(el => { const box = el.getBoundingClientRect(); return el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().replace(/\s+/g, '.') : '') + `[${Math.round(box.left)}→${Math.round(box.right)}]`; })
      : null);
    assert.equal(overflow, null, `${label} tràn ngang ở ${width}px: ${overflow}`);
    if (width === 390) await page.screenshot({ path: `artifacts/${label}-mobile.png`, fullPage, animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

// Người chạy: trang giải có chính sách hủy; hủy vé trả bằng ví, số dư tăng; hủy đơn giữ chỗ; vé chuyển khoản hoàn vào phần bị khóa.
async function runnerScenario(browser, base) {
  const f = await openEvent('Giải Sông Hương');
  const other = await openEvent('Giải Đèo Hải Vân');
  const runner = await createUser('Lê Thu Hà', 'RUNNER', 300000);
  const bookingId = await buyWithWallet(base, runner, f);
  await hold(base, runner, other);
  const page = await signedInPage(browser, base, runner);

  // Trang giải (render phía server) có mục chính sách hủy.
  await page.goto(`${WEB_URL}/events/${f.event.slug}`);
  await expect(page.getByRole('heading', { name: 'Chính sách hủy vé' })).toBeVisible();
  await expect(page.locator('body')).toContainText('7 ngày trước ngày chạy');
  await expect(page.locator('body')).toContainText('Giải bị hủy thì mọi vé được hoàn 100%');

  // Vé của tôi: nút Hủy vé, hộp xác nhận có phiếu hoàn ghi đúng số tiền.
  await page.goto(`${WEB_URL}/account`);
  const ticket = page.locator('.runner-ticket').filter({ hasText: 'Giải Sông Hương' });
  await expect(ticket).toContainText('Tự hủy được tới');
  await ticket.getByRole('button', { name: 'Hủy vé' }).click();
  const dialog = page.getByRole('dialog', { name: 'Hủy vé và hoàn tiền' });
  await expect(dialog).toContainText('Bạn đã trả');
  await expect(dialog.locator('.refund-total')).toContainText(vnd(100000));
  await expect(dialog).toContainText('Không hoàn tác được');
  await checkViewports(page, 'cancel-ticket-dialog', { fullPage: false });
  await dialog.getByRole('button', { name: `Hủy vé và nhận ${vnd(100000)}` }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã hủy vé' })).toContainText(`${vnd(100000)} đã vào ví RunFurther`);
  await expect(ticket).toContainText('Đã hủy · đã hoàn tiền');
  await expect(ticket).toContainText(`Đã hoàn ${vnd(100000)} vào ví`);
  await expect(ticket.getByRole('button', { name: 'Hủy vé' })).toHaveCount(0);
  await expect(page.locator('.runner-metrics')).toContainText('300.000');
  assert.equal((await balanceOf(runner)).balance, 300000);
  assert.equal((await Booking.findById(bookingId)).status, 'CANCELLED');

  // Đơn giữ chỗ ở giải khác: hủy ngay để chọn lại cự ly.
  const holding = page.locator('.booking-group-holding');
  await expect(holding).toContainText('Giải Đèo Hải Vân');
  await holding.getByRole('button', { name: 'Hủy giữ chỗ' }).click();
  const holdDialog = page.getByRole('dialog', { name: 'Hủy đơn giữ chỗ' });
  await expect(holdDialog).toContainText('suất được trả lại ngay');
  await holdDialog.getByRole('button', { name: 'Hủy giữ chỗ' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Đã hủy đơn giữ chỗ' })).toBeVisible();
  await expect(page.locator('.booking-group-holding')).toHaveCount(0);
  assert.equal((await EventCategory.findById(other.category._id)).quotaHold, 0);
  await checkViewports(page, 'cancel-account');

  // Vé trả bằng chuyển khoản: hộp xác nhận báo phần chỉ dùng mua vé; trang ví tách phần đó và chỉ cho rút tiền thường.
  const payer = await createUser('Trần Minh Khoa', 'RUNNER', 0);
  await buyWithTransfer(base, payer, f);
  const payerPage = await signedInPage(browser, base, payer);
  await payerPage.goto(`${WEB_URL}/account`);
  await payerPage.locator('.runner-ticket').filter({ hasText: 'Giải Sông Hương' }).getByRole('button', { name: 'Hủy vé' }).click();
  const lockedDialog = payerPage.getByRole('dialog', { name: 'Hủy vé và hoàn tiền' });
  await expect(lockedDialog.locator('.refund-locked')).toContainText(`${vnd(100000)} chỉ dùng để mua vé giải chạy`);
  await checkViewports(payerPage, 'cancel-transfer-dialog', { fullPage: false });
  await lockedDialog.getByRole('button', { name: `Hủy vé và nhận ${vnd(100000)}` }).click();
  await expect(payerPage.getByRole('status').filter({ hasText: 'Đã hủy vé' })).toContainText('chỉ dùng để mua vé');
  await payerPage.goto(`${WEB_URL}/account/wallet`);
  await expect(payerPage.locator('.balance-locked')).toContainText(`Trong đó ${vnd(100000)} chỉ dùng để mua vé giải chạy`);
  await expect(payerPage.locator('body')).toContainText('Hoàn tiền vé đã hủy');
  await checkViewports(payerPage, 'cancel-wallet');
  const wallet = await balanceOf(payer);
  assert.deepEqual([wallet.balance, wallet.lockedBalance], [100000, 100000]);

  assert.deepEqual([...page.errors, ...payerPage.errors], []);
}

// Chủ giải: giải đã hủy có bảng hoàn tiền trên cùng, hoàn tất cả bằng một nút; tiền chuyển khoản thừa cộng vào ví;
// Super Admin hoàn thay cho giải khác. Tổng tiền hoàn của giải phải bằng tổng tiền các đơn đã trả.
async function organizerScenario(browser, base) {
  const f = await openEvent('Giải Phá Tam Giang');
  const runners = [];
  for (let i = 0; i < 3; i++) {
    const runner = await createUser('Người chạy ' + (i + 1), 'RUNNER', 300000);
    runners.push({ runner, bookingId: await buyWithWallet(base, runner, f) });
  }
  const payer = await createUser('Người chuyển khoản', 'RUNNER', 0);
  runners.push({ runner: payer, bookingId: await buyWithTransfer(base, payer, f) });
  const paidTotal = (await Booking.find({ eventId: f.event._id, status: 'PAID' }).lean()).reduce((sum, b) => sum + b.finalAmount, 0);
  await call(base, f.owner, '/admin/events/' + f.event._id, 'PATCH', { status: 'CANCELLED' });

  const page = await signedInPage(browser, base, f.owner);
  await page.goto(`${WEB_URL}/organizer/events/${f.event._id}`);
  const board = page.getByRole('region', { name: 'Hoàn tiền cho người chạy' });
  await expect(board).toContainText('Vé đã trả chưa hoàn');
  await board.getByRole('button', { name: `Hoàn tiền cho tất cả (4 vé · ${vnd(400000)})` }).click();
  await expect(board.getByRole('group', { name: 'Xác nhận hoàn tiền tất cả' })).toContainText('Không hoàn tác được');
  await checkViewports(page, 'refund-board-confirm');
  await board.getByRole('button', { name: 'Xác nhận hoàn' }).click();
  await expect(board.locator('.refund-result')).toContainText('hoàn 4 vé');
  await expect(board).toContainText('Mọi vé đã trả của giải đều đã được hoàn.');
  await expect(board.locator('.is-owed')).toContainText(vnd(100000));
  await checkViewports(page, 'refund-board-done');
  const credits = await Ledger.find({ idempotencyKey: { $in: runners.map(item => 'refund:' + item.bookingId) } }).lean();
  assert.equal(credits.length, 4);
  assert.equal(credits.reduce((sum, row) => sum + row.amount, 0), paidTotal, 'Tổng tiền hoàn phải bằng tổng tiền các đơn đã trả');

  // Tiền chuyển khoản thừa: đơn đã trả bằng ví mà chuyển khoản vẫn đến.
  const g = await openEvent('Giải Cầu Trường Tiền');
  const twice = await createUser('Người trả hai lần', 'RUNNER', 300000);
  const twiceBooking = await Booking.findById(await buyWithWallet(base, twice, g));
  await SepayReceipt.create({ connectionId: 'ui', kind: 'BOOKING', eventId: g.event._id, providerId: 'ui-' + Date.now(), fingerprint: 'ui', bankBin: '970422',
    accountNumber: '123456789', referenceCode: 'FTUITHUA01', transferType: 'in', amount: 100000, paidAt: new Date(), transferCode: twiceBooking.orderCode,
    content: twiceBooking.orderCode, status: 'REVIEW', reason: 'BOOKING_ALREADY_PAID_OR_CANCELLED' });
  const ownerG = await signedInPage(browser, base, g.owner);
  await ownerG.goto(`${WEB_URL}/organizer/events/${g.event._id}`);
  await ownerG.getByRole('button', { name: 'Tiền vé' }).click();
  const receipts = ownerG.getByRole('region', { name: 'Giao dịch SePay cần đối soát' });
  await receipts.getByRole('button', { name: 'Cộng vào ví người chuyển' }).click();
  await expect(receipts.getByRole('group', { name: `Xác nhận cộng ${vnd(100000)} vào ví` })).toContainText('Đối chiếu sao kê trước');
  await checkViewports(ownerG, 'sepay-excess-confirm');
  await receipts.getByRole('button', { name: `Xác nhận cộng ${vnd(100000)}` }).click();
  await expect(receipts.getByRole('status').filter({ hasText: 'Đã cộng' })).toContainText(twiceBooking.orderCode);
  const twiceWallet = await balanceOf(twice);
  assert.deepEqual([twiceWallet.balance, twiceWallet.lockedBalance], [300000, 100000]);

  // Super Admin hoàn thay cho một giải đã hủy mà chủ giải chưa hoàn.
  const h = await openEvent('Giải Đồi Vọng Cảnh');
  const late = await createUser('Người chờ hoàn', 'RUNNER', 300000);
  await buyWithWallet(base, late, h);
  await call(base, h.owner, '/admin/events/' + h.event._id, 'PATCH', { status: 'CANCELLED' });
  const admin = await createUser('Quản trị viên', 'SUPER_ADMIN');
  const adminPage = await signedInPage(browser, base, admin);
  await adminPage.goto(`${WEB_URL}/admin`);
  await adminPage.getByRole('button', { name: 'Kiểm duyệt giải' }).click();
  await adminPage.locator('.organizer-event').filter({ hasText: 'Giải Đồi Vọng Cảnh' }).getByRole('button', { name: 'Hoàn tiền vé' }).click();
  const adminDialog = adminPage.getByRole('dialog', { name: 'Hoàn tiền vé: Giải Đồi Vọng Cảnh' });
  await adminDialog.getByRole('button', { name: /Hoàn tiền cho tất cả \(1 vé/ }).click();
  await adminDialog.getByRole('button', { name: 'Xác nhận hoàn' }).click();
  await expect(adminDialog).toContainText('Mọi vé đã trả của giải đều đã được hoàn.');
  await checkViewports(adminPage, 'refund-admin', { fullPage: false });
  assert.equal((await balanceOf(late)).balance, 300000);

  assert.deepEqual([...page.errors, ...ownerG.errors, ...adminPage.errors], []);
}

const SCENARIOS = [runnerScenario, organizerScenario];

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
