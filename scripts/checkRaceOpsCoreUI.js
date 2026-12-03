// P30 A · Mỗi task bổ sung bước kiểm tương ứng. Task 1 dùng API giả lập, không kết nối database.
// Cần web có sẵn ở cổng 3000. Chạy riêng phép đo màu: node scripts/checkRaceOpsCoreUI.js --contrast
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { STATION_KINDS } = require('../src/lib/stationKinds.cjs');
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
  await dialog.getByLabel('Vai trò', { exact: true }).selectOption('WATER_STATION');
  await dialog.getByRole('button', { name: 'Tạo trạm mới', exact: true }).click();
  await dialog.getByLabel('Tên trạm', { exact: true }).fill('Trạm nước 2');
  await dialog.getByLabel('Km trên đường chạy', { exact: true }).fill('5');
  await dialog.getByRole('button', { name: 'Lưu trạm', exact: true }).click();
  await expect(dialog.getByLabel('Trạm được phân công', { exact: true })).toHaveValue('station-1');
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
  await dialog.getByLabel('Vai trò', { exact: true }).selectOption('WATER_STATION');
  await dialog.getByLabel('Trạm được phân công', { exact: true }).selectOption('station-1');
  await dialog.getByRole('button', { name: 'Tạo phân công', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(stations.length, 1, 'Hai người dùng chung một bản ghi trạm');
  assert.deepEqual(accounts[0].assignment, accounts[1].assignment);
  await page.getByRole('button', { name: 'Sửa phân công', exact: true }).first().click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Trạm được phân công', { exact: true })).toHaveValue('station-1');
  await dialog.getByLabel('Vai trò', { exact: true }).selectOption('MEDICAL');
  await expect(dialog.getByLabel('Trạm được phân công', { exact: true })).toHaveValue('');
  await expect(dialog.getByRole('option', { name: /Trạm nước 2/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.getByRole('button', { name: 'Tình nguyện viên', exact: true }).click();
  await page.getByRole('button', { name: 'Duyệt đơn', exact: true }).first().click();
  await page.getByRole('dialog').getByLabel('Trạm được phân công', { exact: true }).selectOption('station-1');
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goto(WEB_URL + '/events/race-ops-fixture/staff');
  await page.getByRole('button', { name: 'Duyệt đơn', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Trạm được phân công', { exact: true }).selectOption('station-1');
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
  await expect(page.getByRole('status')).toContainText('thời hạn 72 giờ');
  await expect(page.getByRole('link', { name: 'Điểm danh', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Duyệt đơn', exact: true })).toHaveCount(0);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: path.join(SHOTS, `quyen-sau-giai-${width}.png`), fullPage: true });
  }
  await page.goto(WEB_URL + '/events/race-ops-fixture/staff/checkin');
  await expect(page.getByRole('alert')).toContainText('Điểm danh và phát race kit đã khóa');
  await expect(page.getByRole('button', { name: 'Quét QR bằng camera', exact: true })).toHaveCount(0);
  console.log('PASS: Task 3 · cổng nhân sự giữ quyền sau giải và khóa điểm danh/kit, ảnh 390/1440.');
}
async function main() {
  checkContrast();
  if (process.argv.includes('--contrast')) return;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 1000 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await checkTask1(page);
    assert.deepEqual(errors, [], 'Không có lỗi JavaScript trên trang');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
