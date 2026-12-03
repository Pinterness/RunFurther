// P30 A · Mỗi task bổ sung bước kiểm tương ứng. Task 1 dùng API giả lập, không kết nối database.
// Cần web có sẵn ở cổng 3000. Chạy riêng phép đo màu: node scripts/checkRaceOpsCoreUI.js --contrast
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { STATION_KINDS } = require('../src/lib/stationKinds.cjs');
const { screenshots: checkViewports, checkContrast: checkStationContrast } = require('./checkRaceOpsUIHelpers.cjs');
const WEB_URL = process.env.WEB_TEST_URL || 'http://localhost:3000';
const SHOTS = path.join('.codex-scratch', 'p30-a', 'task-1');

function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
function contrast(first, second) {
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function checkContrast() {
  for (const theme of Object.values(STATION_KINDS)) {
    const button = contrast(theme.button, theme.foreground), text = contrast(theme.text, theme.background);
    assert.ok(button >= 7, theme.label + ': nút chính chưa đạt 7:1');
    assert.ok(text >= 4.5, theme.label + ': chữ chưa đạt 4,5:1');
    console.log(`${theme.label}: nút ${button.toFixed(2)}:1; chữ ${text.toFixed(2)}:1`);
  }
  for (const [name, fg, bg] of [['Nội dung ô chọn', '#20241E', '#FFFEFA'], ['Nút phụ', '#263426', '#FFFEFA'], ['Lỗi', '#953619', '#FFFEFA'], ['Thông báo quyền sau giải', '#344C2C', '#EAF0E1'], ['Thông báo khóa thao tác', '#953619', '#FFF0E9']]) {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= 4.5, name + ': tương phản chưa đạt');
    console.log(`${name}: ${ratio.toFixed(2)}:1`);
  }
  for (const [name, fg, bg] of [['Giờ súng ở kết quả', '#20241E', '#FFFEFA'], ['Nhãn giờ ở kết quả', '#6B7166', '#FFFEFA'],
    ['Tiêu đề cột thời gian', '#6B7166', '#F8F7F3'], ['Giờ súng ở thẻ vé', '#6A705E', '#FFFEFA'],
    ['Nhãn giờ ở chứng nhận', '#6B7166', '#FFFDF6'], ['Giá trị giờ ở chứng nhận', '#B84220', '#FFFDF6']]) {
    const ratio = contrast(fg, bg);
    assert.ok(ratio >= 4.5, name + ': tương phản chữ chưa đạt WCAG AA');
    console.log(`${name}: ${ratio.toFixed(2)}:1`);
  }
}
async function checkTask1(page) {
  const stations = [], accounts = [], reviews = [];
  let sessionRole = 'STAFF_MANAGER';
  const candidates = ['owner', 'manager'].map(id => ({ _id: 'app-' + id, applicant: { fullName: 'Ứng viên ' + id, email: id + '@test.local', phone: '0900000000' }, desiredRole: 'WATER_STATION', status: 'PENDING', createdAt: '2026-12-01' }));
  const event = { _id: 'event-1', slug: 'race-ops-fixture', name: 'Ngày đua · Phân công trạm', status: 'REGISTRATION_OPEN', moderation: { state: 'ACTIVE' },
    dateInfo: { registrationStart: '2026-12-01', registrationEnd: '2030-01-01', raceDate: '2030-01-02' }, location: { city: 'Huế', venue: 'Công viên' } };
  await page.addInitScript(() => {
    localStorage.setItem('rf_token', 'fixture-token');
    localStorage.setItem('rf_user', JSON.stringify({ id: 'owner-1', fullName: 'Chủ giải', systemRole: 'RUNNER' }));
    if (localStorage.getItem('rf_fixture_token_only')) sessionStorage.removeItem('rf_staff');
    else sessionStorage.setItem('rf_staff', JSON.stringify({ eventId: 'event-1', loginCode: 'MANAGER' }));
  });
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), apiPath = url.pathname.replace(/^\/api/, ''), method = req.method();
    const body = req.postData() ? req.postDataJSON() : null;
    const reply = (json, status = 200) => route.fulfill({ json, status });
    if (method === 'OPTIONS') return reply({});
    if (apiPath === '/auth/me') return reply({ user: { id: 'owner-1', fullName: 'Chủ giải', systemRole: 'RUNNER' } });
    if (apiPath === '/admin/organizer-access') return reply({ application: { status: 'APPROVED' } });
    if (apiPath === '/notifications') return reply({ notifications: [] });
    // Tab Thông tin giải có ô ngân hàng; API thật luôn trả mảng banks.
    if (apiPath === '/banks') return reply({ banks: [] });
    if (apiPath === '/events/race-ops-fixture') return reply({ event });
    if (apiPath === '/admin/events/event-1') return reply({ event, categories: [] });
    if (apiPath === '/staff/events/event-1/session') return reply({ event, operational: event.status !== 'COMPLETED', raceOps: { canEditFinish: ['TIMING', 'EVENT_ADMIN'].includes(sessionRole), canCloseMedical: ['MEDICAL', 'EVENT_ADMIN'].includes(sessionRole) }, staff: { id: 'manager-1', employeeName: 'Người trực kiểm thử', accountType: sessionRole, assignment: {} } });
    if (/\/(admin|staff)\/events\/event-1\/stations$/.test(apiPath)) {
      if (method === 'POST') {
        const station = { _id: 'station-' + (stations.length + 1), eventId: event._id, ...body };
        stations.push(station); return reply({ station }, 201);
      }
      return reply({ stations });
    }
    if (apiPath === '/admin/events/event-1/staff') {
      if (method === 'POST') {
        const selected = stations.find(station => station._id === body.stationId);
        if (body.accountType === 'WATER_STATION') assert.equal(selected?.kind, body.accountType, 'Phân công phải gửi trạm đúng loại');
        const account = { _id: 'account-' + (accounts.length + 1), ...body, status: 'ACTIVE', loginCode: 'FIXTURE', assignment: selected ? { stationId: selected._id, locationName: selected.name, km: selected.km } : { locationName: body.locationName } };
        accounts.push(account); return reply({ account }, 201);
      }
      return reply({ accounts });
    }
    if (/\/(admin|staff)\/events\/event-1\/volunteers$/.test(apiPath)) {
      const applications = candidates.filter(item => item.status === 'PENDING');
      return reply({ applications, total: applications.length, totalPages: 1 });
    }
    if (apiPath.endsWith('/review')) {
      reviews.push({ path: apiPath, body });
      const candidate = candidates.find(item => apiPath.includes(item._id));
      candidate.status = body.status;
      assert.equal(body.stationId, stations[0]._id, 'Duyệt đơn phải dùng cùng trạm với phân công trực tiếp');
      return reply({ application: candidate, loginCode: 'APPROVED' });
    }
    return reply({});
  });
  await page.goto(WEB_URL + '/organizer/events/event-1');
  await page.getByRole('button', { name: 'Nhân sự', exact: true }).click();
  await page.getByRole('button', { name: 'Thêm nhân sự', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Họ tên nhân sự').fill('Lan');
  await dialog.getByRole('combobox', { name: 'Vai trò', exact: true }).selectOption('WATER_STATION');
  await dialog.getByRole('button', { name: 'Tạo trạm mới', exact: true }).click();
  await dialog.getByLabel('Tên trạm', { exact: true }).fill('Trạm nước 2');
  await dialog.getByLabel('Km trên đường chạy', { exact: true }).fill('5');
  await dialog.getByRole('button', { name: 'Lưu trạm', exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'Trạm được phân công', exact: true })).toHaveValue('station-1');
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const width of [390, 1440, 768, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Trang tràn ngang ở ' + width);
    assert.equal(await dialog.evaluate(node => node.scrollWidth > node.clientWidth), false, 'Hộp phân công tràn ngang ở ' + width);
    if ([390, 1440].includes(width)) await page.screenshot({ path: path.join(SHOTS, `phan-cong-${width}.png`), fullPage: true });
  }
  await dialog.getByRole('button', { name: 'Tạo phân công', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Trạm nước 2 · km 5', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Thêm nhân sự', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Họ tên nhân sự').fill('Minh');
  await dialog.getByRole('combobox', { name: 'Vai trò', exact: true }).selectOption('WATER_STATION');
  await dialog.getByRole('combobox', { name: 'Trạm được phân công', exact: true }).selectOption('station-1');
  await dialog.getByRole('button', { name: 'Tạo phân công', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(stations.length, 1, 'Hai người dùng chung một bản ghi trạm');
  assert.deepEqual(accounts[0].assignment, accounts[1].assignment);
  await page.getByRole('button', { name: 'Sửa phân công', exact: true }).first().click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox', { name: 'Trạm được phân công', exact: true })).toHaveValue('station-1');
  await dialog.getByRole('combobox', { name: 'Vai trò', exact: true }).selectOption('MEDICAL');
  await expect(dialog.getByRole('combobox', { name: 'Trạm được phân công', exact: true })).toHaveValue('');
  await expect(dialog.getByRole('option', { name: /Trạm nước 2/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: 'Tình nguyện viên', exact: true }).click();
  await page.getByRole('button', { name: 'Duyệt đơn', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('combobox', { name: 'Trạm được phân công', exact: true }).selectOption('station-1');
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto(WEB_URL + '/events/race-ops-fixture/staff');
  await page.getByRole('button', { name: 'Duyệt đơn', exact: true }).click();
  await page.getByRole('dialog').getByRole('combobox', { name: 'Trạm được phân công', exact: true }).selectOption('station-1');
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(reviews.length, 2);
  assert.ok(reviews[0].path.startsWith('/admin/'));
  assert.ok(reviews[1].path.startsWith('/staff/'));
  console.log('PASS: Task 1 · tạo/chọn trạm chung, sửa vai trò bỏ trạm sai loại, hai luồng duyệt đơn, viewport 360/390/768/1440. API giả lập, không đụng DB.');
  event.status = 'COMPLETED'; sessionRole = 'EVENT_ADMIN';
  await page.evaluate(() => { sessionStorage.removeItem('rf_staff'); localStorage.setItem('rf_fixture_token_only', '1'); });
  await page.goto(WEB_URL + '/events/race-ops-fixture/staff');
  await expect(page.getByRole('heading', { name: 'Phân công của tôi', exact: true })).toBeVisible();
  // StationShell cũng có một vùng status (aria-live) riêng, nên lọc đúng thông báo quyền sau giải.
  await expect(page.getByRole('status').filter({ hasText: 'thời hạn 72 giờ' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Điểm danh', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Duyệt đơn', exact: true })).toHaveCount(0);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: path.join(SHOTS, `quyen-sau-giai-${width}.png`), fullPage: true });
  }
  await page.goto(WEB_URL + '/events/race-ops-fixture/staff/checkin');
  // Next chèn thêm vùng alert báo đổi trang (route announcer), nên lọc theo nội dung.
  await expect(page.getByRole('alert').filter({ hasText: 'Điểm danh và phát race kit đã khóa' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Quét QR bằng camera', exact: true })).toHaveCount(0);
  console.log('PASS: Task 3 · cổng nhân sự giữ quyền sau giải và khóa điểm danh/kit, ảnh 390/1440.');
}
// Task 6 dùng API thật cho cả SSR của kết quả và trang cá nhân. Chạy riêng: node scripts/checkRaceOpsCoreUI.js --results
// Cần web có sẵn ở 3000 và cổng 5000 trống. Harness chỉ mở MongoDB trong bộ nhớ, không dùng URI của DB thật.
async function checkTask6(browser) {
  process.env.JWT_SECRET = 'ui-race-ops-results-secret';
  const mongoose = require('mongoose');
  const { randomUUID } = require('node:crypto');
  const { app } = require('../src/backend/server');
  const { createBackendHarness } = require('../tests/helpers/backendHarness');
  // SSR của web đang trỏ cổng 5000, nên adapter chỉ đổi cổng nghe của app; vòng đời DB vẫn do harness quản lý.
  const harness = createBackendHarness({ app: { listen: () => app.listen(5000, '127.0.0.1') }, dbName: 'runfurther_ui_race_ops_results' });
  const context = await browser.newContext();
  try {
    await harness.start();
    const owner = await harness.createUser({ fullName: 'Người chạy giờ súng', dob: '1990-01-01' });
    const Event = require('../src/backend/models/Event'), Category = require('../src/backend/models/EventCategory');
    const Account = require('../src/backend/models/EventAccount'), Registration = require('../src/backend/models/Registration');
    const event = await Event.create({ slug: 'ui-gio-sung', name: 'Ngày đua · Giờ súng', createdBy: owner.id, status: 'REGISTRATION_CLOSED',
      dateInfo: { registrationStart: '2026-01-01', registrationEnd: '2026-01-02', raceDate: '2026-01-03' }, location: { city: 'Huế', venue: 'Vạch đích' } });
    const category = await Category.create({ eventId: event._id, code: '21K', name: '21K', distance: 21, quotaTotal: 100 });
    await Account.create({ eventId: event._id, userId: owner.id, employeeName: owner.fullName, accountType: 'EVENT_ADMIN', loginCode: 'OWNER-UI', createdBy: owner.id });
    const reg = await Registration.create({ userId: owner.id, eventId: event._id, categoryId: category._id, bibNumber: '21K-0001', qrToken: 'qr-ui-gio-sung',
      runnerProfile: { fullName: owner.fullName, email: owner.email, phone: '0900000000' }, payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 } });
    const apiPath = '/staff/events/' + event._id, startedAt = new Date(Date.now() - 7200000).toISOString();
    const start = await harness.request(apiPath + '/start', { method: 'POST', as: owner, body: { categoryId: String(category._id), wave: '', startedAt, clientId: randomUUID() } });
    assert.equal(start.status, 201, JSON.stringify(start.body));
    const finish = await harness.request(apiPath + '/finish', { method: 'POST', as: owner, body: { bibNumber: reg.bibNumber, tappedAt: new Date(Date.parse(startedAt) + 3600000).toISOString(), clientId: randomUUID() } });
    assert.equal(finish.status, 201, JSON.stringify(finish.body)); assert.equal(finish.body.registration.finishResult.chipTime, undefined);
    await context.addInitScript(({ token, fullName }) => {
      localStorage.setItem('rf_token', token); localStorage.setItem('rf_user', JSON.stringify({ fullName, systemRole: 'RUNNER' }));
    }, owner);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const shots = path.join('.codex-scratch', 'p30-a', 'task-6'); fs.mkdirSync(shots, { recursive: true });
    async function checkViewports(name) {
      for (const width of [390, 1440, 768, 360]) {
        await page.setViewportSize({ width, height: 1000 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name + ' tràn ngang ở ' + width);
        if ([390, 1440].includes(width)) await page.screenshot({ path: path.join(shots, `${name}-${width}.png`), fullPage: true });
      }
    }
    await page.goto(WEB_URL + '/events/ui-gio-sung/results');
    await expect(page.locator('.results-header')).toContainText('Giờ súng tính từ lúc bấm súng xuất phát của cự ly; thời gian chip tính từ lúc người chạy qua thảm xuất phát.');
    await expect(page.getByRole('row').filter({ hasText: '21K-0001' })).toContainText('1:00:00');
    await expect(page.getByRole('row').filter({ hasText: '21K-0001' })).toContainText('Giờ súng');
    await checkViewports('ket-qua');
    await page.goto(WEB_URL + '/account');
    await expect(page.locator('.runner-ticket').filter({ hasText: '21K-0001' })).toContainText('Giờ súng 1:00:00');
    await expect(page.getByRole('link', { name: 'Xem chứng nhận', exact: true })).toBeVisible();
    await checkViewports('the-ve');
    await page.goto(WEB_URL + '/certificate/' + reg._id);
    await expect(page.locator('.certificate-stat').filter({ hasText: 'Giờ súng' })).toContainText('1:00:00');
    await expect(page.locator('.certificate-sheet')).not.toContainText('Thời gian chip');
    await checkViewports('chung-nhan');
    assert.deepEqual(errors, []);
    console.log('PASS: Task 6 · API thật bấm súng → ghi đích → kết quả/thẻ vé/chứng nhận có Giờ súng, không tạo chip time; viewport 360/390/768/1440.');
  } finally { await context.close(); await harness.stop(); }
}
// Task 12 đi qua giao diện và API thật, không route.fulfill: setOffline phải chặn được request của máy trạm.
async function checkTask12(browser) {
  process.env.JWT_SECRET = 'ui-race-ops-core-secret';
  const mongoose = require('mongoose');
  const { app } = require('../src/backend/server');
  const { createBackendHarness } = require('../tests/helpers/backendHarness');
  const Event = require('../src/backend/models/Event'), Category = require('../src/backend/models/EventCategory');
  const Account = require('../src/backend/models/EventAccount'), Registration = require('../src/backend/models/Registration');
  const Station = require('../src/backend/models/Station');
  const contexts = [], errors = [], shots = path.join('.codex-scratch', 'p30-a', 'task-12');
  let rejectListen;
  const listenError = new Promise((resolve, reject) => { rejectListen = reject; });
  // Harness sở hữu replica set và dọn DB; đổi cổng để cả SSR của kết quả cũng dùng API trong bộ nhớ.
  const harness = createBackendHarness({ dbName: 'runfurther_ui_race_ops_core', app: { listen: () => {
    const server = app.listen(5000, '127.0.0.1');
    server.once('error', error => rejectListen(error.code === 'EADDRINUSE'
      ? new Error('Cổng 5000 đang bận. Tắt API dev trước khi chạy script kiểm.') : error));
    return server;
  } } });
  try {
    await Promise.race([harness.start(), listenError]);
    const owner = await harness.createUser({ fullName: 'Chủ giải kiểm luồng ngày đua' });
    const event = await Event.create({ slug: 'p30-a-core-ui', name: 'Ngày đua · Trọn luồng phần A', createdBy: owner.id,
      status: 'REGISTRATION_CLOSED', location: { city: 'Huế', venue: 'Vạch đích' },
      dateInfo: { registrationStart: new Date(Date.now() - 3 * 86400000), registrationEnd: new Date(Date.now() - 2 * 86400000), raceDate: new Date(Date.now() - 3600000) } });
    const category = await Category.create({ eventId: event._id, code: '21K', name: '21K', distance: 21, quotaTotal: 100, rules: { cutOffTimeMinutes: 240 } });
    await Account.create({ eventId: event._id, userId: owner.id, employeeName: owner.fullName,
      accountType: 'EVENT_ADMIN', loginCode: 'P30-CORE-OWNER', createdBy: owner.id });
    const station = await Station.create({ eventId: event._id, name: 'Vạch đích', kind: 'TIMING', km: 21 });
    const timing = await Account.create({ eventId: event._id, employeeName: 'Người trực vạch đích', accountType: 'TIMING',
      loginCode: 'P30-CORE-TIMING', createdBy: owner.id, assignment: { stationId: station._id, locationName: station.name, km: station.km } });
    // Thứ tự BIB khác thứ tự về, và gán BIB thứ ba sau người thứ năm, để phát hiện xếp nhầm theo BIB/giờ gán.
    const bibs = ['21K-0007', '21K-0002', '21K-0006', '21K-0001', '21K-0005', '21K-0004', '21K-0003'];
    for (const [index, bib] of bibs.entries()) await Registration.create({ userId: owner.id, eventId: event._id,
      categoryId: category._id, bibNumber: bib, qrToken: 'qr-p30-core-' + index, status: 'CHECKED_IN',
      runnerProfile: { fullName: 'Người chạy ' + (index + 1), email: `core-${index}@test.local`, phone: '0900000000' },
      payment: { bookingId: new mongoose.Types.ObjectId(), paidAmount: 0 }, logistics: { hasCheckedIn: true, wave: 'B' } });
    const root = '/api/staff/events/' + event._id;
    const queueKey = `rf_race_ops_queue:v1:${event._id}:${timing._id}`;
    async function openPage(identity) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
      contexts.push(context);
      await context.addInitScript(identity => {
        if (identity.token) {
          localStorage.setItem('rf_token', identity.token);
          localStorage.setItem('rf_user', JSON.stringify({ id: identity.id, fullName: identity.fullName, systemRole: 'RUNNER' }));
        } else if (identity.loginCode) sessionStorage.setItem('rf_staff', JSON.stringify(identity));
      }, identity);
      const page = await context.newPage();
      page.setDefaultTimeout(30000);
      page.on('pageerror', error => errors.push(error.message));
      return page;
    }
    const page = await openPage({ eventId: String(event._id), id: String(timing._id), loginCode: timing.loginCode });
    const pending = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), queueKey);
    async function sent(suffix, action, status = 201) {
      // Giữ limiter thật: nếu hàng đợi gặp 429 thì chờ lần tự gửi lại theo Retry-After.
      const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === root + suffix
        && response.request().method() === 'POST' && response.status() !== 429, { timeout: 90000 });
      const [response] = await Promise.all([responsePromise, action()]);
      const url = new URL(response.url());
      assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '5000', 'Máy trạm phải gọi API thật ở cổng 5000');
      const result = await response.json();
      assert.equal(response.status(), status, `${suffix}: ${JSON.stringify(result)}`);
      await expect.poll(pending, { timeout: 90000, message: 'Hàng đợi phải xóa lệnh đã gửi thành công' }).toEqual([]);
      return result;
    }
    await page.goto(WEB_URL + `/events/${event.slug}/staff/timing`);
    await expect(page.getByRole('heading', { name: 'Tính giờ', exact: true })).toBeVisible();
    await page.getByRole('combobox', { name: 'Cự ly', exact: true }).selectOption(String(category._id));
    await page.getByLabel('Đợt xuất phát (để trống: cả cự ly)', { exact: true }).fill('B');
    const { startGun } = await sent('/start', () => page.getByRole('button', { name: 'Xuất phát', exact: true }).click());
    assert.equal(startGun.categoryId, String(category._id)); assert.equal(startGun.wave, 'B');
    const finishes = [];
    for (let index = 0; index < 5; index++) {
      // Cách hơn hai giây để gunTimeSec phân biệt dù header Date chỉ chính xác tới giây.
      await page.waitForTimeout(2100);
      const unknown = index === 2;
      if (!unknown) await page.getByLabel('BIB về đích', { exact: true }).fill(bibs[index]);
      const { finishLog } = await sent('/finish', () => page.getByRole('button', {
        name: unknown ? 'Về đích chưa rõ BIB' : 'Ghi về đích', exact: true,
      }).click());
      assert.equal(finishLog.bibNumber, unknown ? null : bibs[index]);
      assert.equal(finishLog.startGunId, startGun._id);
      assert.equal(finishLog.gunTimeSec, Math.floor((Date.parse(finishLog.tappedAt) - Date.parse(startGun.startedAt)) / 1000));
      assert.ok(!index || finishLog.gunTimeSec > finishes[index - 1].gunTimeSec, 'Giờ súng phải tăng theo thứ tự bấm');
      finishes.push(finishLog);
      await expect(page.locator(`[data-finish-seq="${finishLog.seq}"]`)).toBeVisible();
    }
    const unknown = finishes[2];
    await page.getByRole('button', { name: `Gán BIB #${unknown.seq}`, exact: true }).click();
    await expect(page.getByRole('combobox', { name: 'Số thứ tự cần gán', exact: true })).toHaveValue(unknown._id);
    await page.getByLabel('BIB về đích', { exact: true }).fill(bibs[2]);
    const assigned = await sent(`/finish/${unknown._id}/assign-bib`, () => page.getByRole('button', {
      name: `Gán BIB cho #${unknown.seq}`, exact: true,
    }).click(), 200);
    assert.equal(assigned.finishLog._id, unknown._id); assert.equal(assigned.finishLog.bibNumber, bibs[2]);
    assert.equal(assigned.finishLog.tappedAt, unknown.tappedAt); assert.equal(assigned.finishLog.gunTime, unknown.gunTime);
    finishes[2] = assigned.finishLog;
    await expect(page.locator(`[data-finish-seq="${unknown.seq}"]`)).toContainText(bibs[2]);

    const publicPage = await openPage({});
    await publicPage.goto(WEB_URL + `/events/${event.slug}/results`);
    const resultRows = publicPage.locator('.results-table tbody tr');
    await expect(resultRows).toHaveCount(5);
    const displayed = await resultRows.evaluateAll(rows => rows.map(row => [...row.cells].map(cell => cell.textContent.replace(/\s+/g, ' ').trim())));
    assert.deepEqual(displayed.map(row => [row[0], row[1], row[5]]), finishes.map((log, index) => [String(index + 1), bibs[index], `${log.gunTime} · Giờ súng`]),
      'Kết quả công khai phải đủ năm người, đúng hạng và giờ súng, kể cả người được gán BIB sau');

    await page.bringToFront();
    await page.getByRole('combobox', { name: 'Chế độ vạch đích', exact: true }).selectOption('single');
    await page.context().setOffline(true);
    await expect(page.locator('[data-station="TIMING"] header')).toContainText('Mất mạng');
    for (const [index, bib] of bibs.slice(5).entries()) {
      await page.waitForTimeout(2100);
      await page.getByLabel('BIB về đích', { exact: true }).fill(bib);
      await page.getByRole('button', { name: 'Ghi về đích', exact: true }).click();
      await expect.poll(async () => (await pending()).length).toBe(index + 1);
    }
    const queued = await pending();
    assert.deepEqual(queued.map(row => row.body.bibNumber), bibs.slice(5));
    assert.equal(new Set(queued.map(row => row.clientId)).size, 2);
    assert.ok(queued.every(row => row.path === '/finish' && row.body.clientId === row.clientId));
    // Dòng tóm tắt của màn Tính giờ cũng chứa cụm này, nên so khớp nguyên văn thông báo của khung trạm.
    await expect(page.getByRole('status').filter({ hasText: /^Đã lưu trên máy, chờ gửi \(\d+ mục\)$/ })).toBeVisible();
    const api = async () => {
      const response = await harness.request(root.slice(4) + '/finish', { as: owner });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.hasMore, false);
      return response.body.finishLogs;
    };
    assert.equal((await api()).length, 5, 'Khi mất mạng API chưa được nhận thêm người về đích');
    await page.context().setOffline(false);
    await expect.poll(pending, { timeout: 90000, message: 'Có mạng lại phải tự gửi hết hai lệnh, không bấm gửi thủ công' }).toEqual([]);
    await expect(page.locator('[data-finish-seq]')).toHaveCount(7);
    const saved = await api();
    assert.equal(saved.length, 7, 'API phải có đúng bảy lần về đích, không trùng');
    assert.equal(new Set(saved.map(log => log._id)).size, 7);
    assert.equal(new Set(saved.map(log => log.clientId)).size, 7);
    assert.deepEqual(saved.map(log => log.bibNumber).sort(), [...bibs].sort());
    for (const row of queued) {
      const log = saved.find(log => log.clientId === row.clientId);
      assert.ok(log, 'Phải gửi lại đúng UUID đã lưu khi mất mạng');
      assert.equal(log.tappedAt, row.body.tappedAt); assert.equal(log.bibNumber, row.body.bibNumber);
      assert.equal(log.gunTimeSec, Math.floor((Date.parse(row.body.tappedAt) - Date.parse(startGun.startedAt)) / 1000));
    }

    const ops = await openPage(owner);
    await ops.goto(WEB_URL + `/events/${event.slug}/staff/ops`);
    await expect(ops.getByRole('heading', { name: 'Phòng điều hành', exact: true })).toBeVisible();
    await expect(ops.getByRole('region', { name: 'Dòng sự kiện', exact: true })).toContainText('Chưa có báo cáo phù hợp.');
    await page.bringToFront();
    await page.getByRole('button', { name: 'Báo khẩn', exact: true }).click();
    const reportForm = page.getByRole('form', { name: 'Gửi báo cáo trạm', exact: true });
    const reason = 'P30 A · Cần hỗ trợ khẩn tại vạch đích';
    await reportForm.getByLabel('Lý do', { exact: true }).fill(reason);
    const { report } = await sent('/reports', () => reportForm.getByRole('button', { name: 'Lưu báo cáo', exact: true }).click());
    assert.equal(report.kind, 'URGENT'); assert.equal(report.stationId, String(station._id));
    await ops.bringToFront();
    const urgent = ops.getByRole('region', { name: 'Dòng sự kiện', exact: true }).locator(`[data-report-id="${report._id}"]`);
    await expect(urgent).toContainText(reason, { timeout: 90000 });
    await expect(urgent).toContainText('Báo khẩn · Chưa nhận');
    await expect(urgent).toContainText('Vạch đích · Mức Cao');
    await expect(ops.getByRole('status').filter({ hasText: '1 báo khẩn chưa nhận' })).toBeVisible();
    checkStationContrast();
    await checkViewports(page, 'tinh-gio', shots);
    await checkViewports(ops, 'phong-dieu-hanh', shots);
    assert.deepEqual(errors, [], 'Các trang không được có lỗi JavaScript');
    console.log('PASS: Task 12 · API thật: xuất phát đợt B → 5 người (gán BIB sau) → kết quả đúng hạng giờ súng → mất mạng ghi 2 người, tự gửi đúng UUID/giờ bấm, API đúng 7 log → báo khẩn tới Phòng điều hành; ảnh sáng/tối 1440/390, kiểm tràn ngang 1440/768/390/360 và tương phản thực tế.');
  } finally {
    try { for (const context of contexts) await context.close(); }
    finally { await harness.stop(); }
  }
}
async function main() {
  checkContrast();
  if (process.argv.includes('--contrast')) return;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    if (process.argv.includes('--results')) { await checkTask6(browser); return; }
    const page = await browser.newPage({ viewport: { width: 390, height: 1000 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await checkTask1(page);
    await checkTask6(browser);
    assert.deepEqual(errors, [], 'Không có lỗi JavaScript trên trang');
    await page.close();
    await checkTask12(browser);
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
