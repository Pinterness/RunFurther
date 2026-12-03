// Kiểm trên trình duyệt (P25): ban tổ chức tải CSV người chạy và doanh thu, nhập kết quả cả giải bằng cách dán bảng,
// rồi trang kết quả công khai hiện đúng DNF/DNS.
// Trang gọi API thật: app Express chạy với MongoDB replica set trong bộ nhớ, lắng nghe ở cổng 5000 để cả trang render
// phía server (trang kết quả) lẫn request từ trình duyệt đều vào đây. Không đụng database dev hay Atlas.
// Cần web đang chạy (npm run dev:web), cổng 5000 còn trống (tắt dev:api), và Chrome. Chạy: npm run test:organizer-export-ui
process.env.JWT_SECRET = 'ui-check-organizer-export-secret';

const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const Wallet = require('../src/backend/models/Wallet');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const Registration = require('../src/backend/models/Registration');

const WEB_URL = process.env.WEB_URL ?? 'http://localhost:3000';
const API_PORT = 5000;
const DAY = 86400000;
const VIEWPORTS = [1440, 768, 390, 360];
// Tên do người chạy tự gõ khi đặt vé; API nhận mọi tên không rỗng, nên file CSV phải tự chặn công thức.
const FORMULA_NAME = '=HYPERLINK("http://x.test","Bấm")';
let seq = 0;

async function startBackend() {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri('runfurther_ui_organizer_export'));
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  const server = app.listen(API_PORT, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', (error) => reject(error.code === 'EADDRINUSE'
      ? new Error(`Cổng ${API_PORT} đang bận. Tắt npm run dev:api trước khi chạy script này.`) : error));
  });
  return { replSet, server, base: `http://127.0.0.1:${API_PORT}` };
}

async function createUser(fullName, balance = 0) {
  seq += 1;
  const user = await User.create({ fullName, email: `ui-export-${seq}@ui.local`, passwordHash: 'unused' });
  await Wallet.create({ userId: user._id, balance, currency: 'VND' });
  const token = jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET);
  return { id: String(user._id), token, user: { id: String(user._id), fullName, email: user.email, systemRole: 'RUNNER' } };
}

// Gọi API thật từ phía script (không qua giao diện) để dựng dữ liệu.
async function call(base, account, apiPath, method = 'GET', body) {
  const response = await fetch(base + '/api' + apiPath, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + account.token }, body: body && JSON.stringify(body) });
  const data = await response.json();
  assert.ok(response.ok, `${method} ${apiPath} → ${response.status} ${JSON.stringify(data)}`);
  return data;
}

// Người chạy mua vé bằng ví qua luồng đặt vé thật; trả BIB được cấp.
async function buy(base, f, category, fullName, phone, gender = 'Nam') {
  const runner = await createUser(fullName, 1000000);
  const runnerInfo = { fullName, email: `nguoichay${++seq}@ui.local`, phone, gender, birthday: '1994-03-08', nationality: 'Việt Nam' };
  const { booking } = await call(base, runner, '/bookings/hold', 'POST', { eventId: f.event._id, categoryId: category._id, runnerInfo, paymentMethod: 'WALLET' });
  await call(base, runner, '/bookings/' + booking._id + '/confirm', 'POST', { paymentMethod: 'WALLET' });
  const ticket = await Registration.findOne({ 'payment.bookingId': booking._id }).lean();
  return { runner, bookingId: booking._id, bib: ticket.bibNumber };
}

// Mọi request /api của trình duyệt được chuyển sang backend trong bộ nhớ, giữ nguyên method, header và body.
async function proxyApi(page, base) {
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const apiPath = url.pathname.slice(url.pathname.indexOf('/api'));
    const headers = { ...request.headers() };
    delete headers.host;
    const response = await fetch(base + apiPath + url.search, { method: request.method(), headers, body: request.postData() ?? undefined });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
  });
}

async function signedInPage(browser, base, account) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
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
async function checkViewports(page, label) {
  await page.screenshot({ path: `artifacts/${label}-desktop.png`, animations: 'disabled' });
  for (const width of VIEWPORTS) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth
      ? [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > window.innerWidth + 1)
        .slice(0, 5).map(el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().replace(/\s+/g, '.') : ''))
      : null);
    assert.equal(overflow, null, `${label} tràn ngang ở ${width}px: ${overflow}`);
    if (width === 390) await page.screenshot({ path: `artifacts/${label}-mobile.png`, animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

// Bấm nút tải, lưu file vào artifacts/ và trả tên file gợi ý cùng các dòng (đã bỏ BOM, tách theo CRLF).
async function download(page, buttonName) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: buttonName }).click()]);
  const saved = path.join('artifacts', 'p25-' + file.suggestedFilename());
  await file.saveAs(saved);
  const text = fs.readFileSync(saved, 'utf8');
  assert.ok(text.startsWith('﻿'), 'file CSV phải mở đầu bằng BOM để Excel đọc đúng tiếng Việt');
  // Tải xong focus vẫn ở nút, không rơi về <body> (soát chuyên gia 03-12).
  await expect(page.getByRole('button', { name: buttonName })).toBeFocused();
  return { name: file.suggestedFilename(), lines: text.slice(1).split('\r\n') };
}

async function scenario(browser, base) {
  // Giải 21K + 5K đang mở bán; 5 người còn vé, 1 người mua 5K rồi tự hủy (P24) để báo cáo doanh thu có vé hủy.
  const owner = await createUser('Chủ giải Sông Hương');
  const org = await Organization.create({ name: 'BTC Sông Hương', slug: 'btc-ui-xuat', ownerId: owner.id });
  await OrganizerApplication.create({ userId: owner.id, organizationName: 'BTC Sông Hương', phone: '0900000000', description: 'Thử giao diện', status: 'APPROVED' });
  const event = await Event.create({
    slug: 'song-huong-marathon-ui', name: 'Sông Hương Marathon', createdBy: owner.id, organizerId: org._id, status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + 10 * DAY), raceDate: new Date(Date.now() + 30 * DAY) },
    location: { city: 'Huế', venue: 'Bờ sông Hương' },
  });
  const half = await EventCategory.create({ eventId: event._id, code: '21K', name: 'Bán marathon', distance: 21, price: 500000, quotaTotal: 100 });
  const short = await EventCategory.create({ eventId: event._id, code: '5K', name: 'Chạy vui', distance: 5, price: 200000, quotaTotal: 100 });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'UIOWNERXUAT', createdBy: owner.id });
  const f = { event };
  const an = await buy(base, f, half, 'Trần An', '0912345678');
  const binh = await buy(base, f, half, FORMULA_NAME, '0923456789', 'Nữ');
  const chi = await buy(base, f, half, 'Phạm Chi', '0934567890', 'Nữ');
  const dung = await buy(base, f, short, 'Võ Dũng', '0945678901');
  const em = await buy(base, f, short, 'Đỗ Em', '0956789012', 'Nữ');
  const quit = await buy(base, f, short, 'Người hủy vé', '0967890123');
  await call(base, quit.runner, '/bookings/' + quit.bookingId + '/cancel', 'POST');

  const page = await signedInPage(browser, base, owner);
  await page.goto(`${WEB_URL}/organizer/events/${event._id}`, { waitUntil: 'networkidle' });

  // 1. Danh sách người chạy: 5 vé còn hiệu lực (vé đã hủy không có), tên kiểu công thức bị vô hiệu, SĐT giữ số 0 đầu.
  await page.getByRole('button', { name: 'Người chạy', exact: true }).click();
  await expect(page.getByText('File có số điện thoại người chạy.')).toBeVisible();
  const runners = await download(page, 'Tải danh sách người chạy');
  assert.match(runners.name, /^song-huong-marathon-ui-nguoi-chay-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.equal(runners.lines[0], '"BIB","Họ tên","Cự ly","Km","Giới tính","Size áo","SĐT","Trạng thái vé","Check-in","Nhận kit","Kết quả","Chip time","Gun time"');
  assert.equal(runners.lines.length, 6);
  const rowOf = bib => runners.lines.find(line => line.startsWith(`"${bib}",`));
  assert.ok(rowOf(binh.bib).includes(`"'=HYPERLINK(""http://x.test"",""Bấm"")"`), 'tên kiểu công thức phải có dấu \' phía trước');
  assert.ok(rowOf(an.bib).includes('"=""0912345678"""'), 'SĐT phải giữ số 0 đầu');
  assert.equal(rowOf(quit.bib), undefined, 'vé đã hủy không được có trong file xuất');
  await checkViewports(page, 'p25-runners');

  // 2. Báo cáo doanh thu: 21K bán 3 vé; 5K còn 2 vé, 1 vé hủy đã hoàn 200.000đ vào ví; dòng tổng ở cuối.
  await page.getByRole('button', { name: 'Tiền vé', exact: true }).click();
  const revenue = await download(page, 'Tải báo cáo doanh thu');
  assert.match(revenue.name, /^song-huong-marathon-ui-doanh-thu-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.deepEqual(revenue.lines.slice(1), [
    '"21K","Bán marathon","21","3","1500000","0","1500000","0","0"',
    '"5K","Chạy vui","5","2","400000","0","400000","1","200000"',
    '"","Tổng cộng","","5","1900000","0","1900000","1","200000"',
  ]);

  // 3. Nhập kết quả sau ngày đua: 5 dòng, dòng thứ 4 của ô dán (sau tiêu đề) gõ nhầm BIB.
  await Event.updateOne({ _id: event._id }, { status: 'COMPLETED', 'dateInfo.raceDate': new Date(Date.now() - DAY), 'dateInfo.registrationEnd': new Date(Date.now() - 2 * DAY) });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Kết quả', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Bảng kết quả' });
  const save = page.getByRole('button', { name: /^Lưu kết quả/ });
  const table = bibC => ['BIB\tChip time\tGun time\tTrạng thái', `${an.bib}\t1:38:20\t1:39:02`, `${binh.bib}\tDNF`, `${bibC}\t1:45:10\t1:46:00\tFINISHED`, `${dung.bib}\t0:24:05`, `${em.bib}\t\t\tDNS`].join('\n');
  await box.fill(table('21K-9999'));
  await expect(page.getByText('Đã nhận 5 dòng.')).toBeVisible();
  await page.getByRole('button', { name: 'Kiểm tra' }).click();
  const errors = page.getByRole('region', { name: 'Lỗi theo dòng' });
  await expect(errors.locator('tbody tr')).toHaveCount(1);
  await expect(errors.locator('tbody tr td').first()).toHaveText('4');
  await expect(errors).toContainText('21K-9999');
  await expect(save).toBeDisabled();
  assert.equal(await Registration.countDocuments({ eventId: event._id, finishResult: { $ne: null } }), 0, 'Kiểm tra không được ghi gì');
  // Bấm Kiểm tra xong focus vẫn ở nút Kiểm tra (nút không bị disabled lúc chờ).
  await expect(page.getByRole('button', { name: 'Kiểm tra' })).toBeFocused();
  // Mở mẫu bảng (dòng chữ có tab rất dài) để kiểm cả trường hợp này không làm trang tràn ngang ở 360px.
  await page.getByText('Xem mẫu bảng').click();
  await checkViewports(page, 'p25-import-errors');
  // Sang tab Người chạy rồi quay lại: bảng đã dán và lỗi vẫn còn.
  await page.getByRole('button', { name: 'Người chạy', exact: true }).click();
  await page.getByRole('button', { name: 'Kết quả', exact: true }).click();
  await expect(box).toHaveValue(table('21K-9999'));
  await expect(errors.locator('tbody tr')).toHaveCount(1);
  // BIB trùng: số dòng nhắc trong câu lỗi là số dòng của ô dán (dòng 2), không phải thứ tự dòng gửi lên API (dòng 1).
  await box.fill(table(an.bib));
  await page.getByRole('button', { name: 'Kiểm tra' }).click();
  await expect(errors.locator('tbody tr')).toHaveCount(1);
  await expect(errors.locator('tbody tr')).toContainText(`BIB ${an.bib} trùng với dòng 2.`);

  await box.fill(table(chi.bib));
  await expect(page.getByText('Bảng đã thay đổi sau lần kiểm tra trước')).toBeVisible();
  await page.getByRole('button', { name: 'Kiểm tra' }).click();
  await expect(page.getByText('Không có lỗi. Sẵn sàng lưu 5 dòng.')).toBeVisible();
  await save.click();
  await expect(page.getByText('Đã lưu kết quả của 5 người chạy.')).toBeVisible();
  const statusOf = async bib => (await Registration.findOne({ eventId: event._id, bibNumber: bib }).lean()).finishResult?.status;
  assert.deepEqual(await Promise.all([an, binh, chi, dung, em].map(item => statusOf(item.bib))), ['FINISHED', 'DNF', 'FINISHED', 'FINISHED', 'DNS']);

  // 4. Trang kết quả công khai (render phía server): người về đích có hạng, DNF/DNS cuối cự ly không hạng.
  const publicPage = await signedInPage(browser, base, owner);
  await publicPage.goto(`${WEB_URL}/events/${event.slug}/results`, { waitUntil: 'networkidle' });
  const rows = await publicPage.locator('.results-table tbody tr').evaluateAll(trs => trs.map(tr => [...tr.cells].map(td => td.innerText.replace(/\s+/g, ' ').trim())));
  assert.deepEqual(rows.map(row => [row[0], row[1], row[5]]), [
    // Cột hạng ghi luôn DNF/DNS (khổ hẹp không thấy cột thời gian), kèm chữ chỉ trình đọc màn hình đọc.
    // P30: có giờ súng thì hiện và xếp hạng theo giờ súng (giờ chính thức); chỉ có chip time thì ghi rõ là chip.
    ['1', an.bib, '1:39:02 · Giờ súng'], ['2', chi.bib, '1:46:00 · Giờ súng'], ['DNF (bỏ cuộc), không xếp hạng', binh.bib, 'DNF bỏ cuộc'],
    ['1', dung.bib, '0:24:05 · Thời gian chip'], ['DNS (không xuất phát), không xếp hạng', em.bib, 'DNS không xuất phát'],
  ]);
  await checkViewports(publicPage, 'p25-public-results');

  // 5. Người bị ghi DNF: thẻ vé nói rõ kết quả, trang chứng nhận không bảo "chờ ban tổ chức nhập kết quả" nữa.
  const runnerPage = await signedInPage(browser, base, binh.runner);
  await runnerPage.goto(`${WEB_URL}/account`, { waitUntil: 'networkidle' });
  await expect(runnerPage.locator('.runner-ticket').filter({ hasText: binh.bib })).toContainText('Kết quả DNF (bỏ cuộc)');
  const binhTicket = await Registration.findOne({ eventId: event._id, bibNumber: binh.bib }).lean();
  await runnerPage.goto(`${WEB_URL}/certificate/${binhTicket._id}`, { waitUntil: 'networkidle' });
  await expect(runnerPage.getByRole('heading', { name: 'Vé này không có chứng nhận hoàn thành' })).toBeVisible();
  await expect(runnerPage.getByText('DNF (bỏ cuộc)')).toBeVisible();
  await expect(runnerPage.getByText('sau khi ban tổ chức nhập kết quả')).toHaveCount(0);
  await checkViewports(runnerPage, 'p25-certificate-dnf');

  assert.deepEqual([...page.errors, ...publicPage.errors, ...runnerPage.errors], []);
}

(async () => {
  const backend = await startBackend();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    fs.mkdirSync('artifacts', { recursive: true });
    await scenario(browser, backend.base);
    console.log('PASS: tải CSV người chạy (BOM, chặn công thức, SĐT giữ số 0) và doanh thu (vé hủy, dòng tổng), nhập 5 dòng có 1 lỗi rồi sửa và lưu, trang kết quả công khai hiện DNF/DNS, thẻ vé và trang chứng nhận của người DNF, 4 khổ màn hình. API thật trên MongoDB trong bộ nhớ.');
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
