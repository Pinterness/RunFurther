const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const QRCode = require('qrcode');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.WEB_TEST_URL || 'http://localhost:3000';
const shots = path.join('.codex-scratch', 'p30-b2', 'staff-portal');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let page;
  try {
    page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const qr = 'RF-' + 'a'.repeat(48), png = await QRCode.toBuffer(qr, { width: 480, margin: 4 });
    const imageUrl = 'data:image/png;base64,' + png.toString('base64');
    await page.addInitScript(({ imageUrl }) => {
      sessionStorage.setItem('rf_staff', JSON.stringify({ eventId: 'event-1', loginCode: 'FIXTURE' }));
      window.cameraDenied = false; window.cameraTracks = []; window.cameraPending = false;
      navigator.mediaDevices.getUserMedia = async () => {
        if (window.cameraDenied) throw new DOMException('Permission denied', 'NotAllowedError');
        if (window.cameraPending) await new Promise(resolve => { window.releaseCamera = resolve; });
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 480;
        const image = new Image(); image.src = imageUrl; await image.decode();
        const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
        const stream = canvas.captureStream(10); window.cameraTracks.push(...stream.getTracks());
        const timer = setInterval(() => context.drawImage(image, 0, 0), 100);
        for (const track of stream.getTracks()) { const original = track.stop.bind(track); track.stop = () => { clearInterval(timer); original(); }; }
        return stream;
      };
    }, { imageUrl });
    let role = 'CHECKIN', active = true, posted = [], lookups = 0, decision = null;
    const race = { _id: 'event-1', name: 'Staff test race', slug: 'staff-fixture', status: 'REGISTRATION_OPEN', dateInfo: { raceDate: '2030-10-01' } };
    const runner = { _id: 'reg-1', bibNumber: '21K-001', status: 'CONFIRMED', runnerProfile: { fullName: 'Runner One', phone: '09••••••01' }, categoryId: { name: '21 km' }, logistics: { shirtSize: 'M', hasCheckedIn: false, raceKitIssued: false } };
    await page.route('**/api/**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname.replace(/^\/api/, '');
      const reply = (json, status = 200) => route.fulfill({ json, status });
      if (request.method() === 'OPTIONS') return reply({});
      if (path === '/events/staff-fixture') return reply({ event: race });
      if (path === '/staff/events/event-1/session') return active ? reply({ event: race, operational: true,
        raceOps: { canCreateReport: role === 'WATER_STATION', canReadBroadcasts: true, canReadReports: role === 'STAFF_MANAGER' },
        staff: { id: 'staff-1', employeeName: 'Volunteer One', accountType: role, assignment: { stationId: 'station-1', locationName: 'Cổng A · 05:00', km: 5 } } }) : reply({ message: 'Mã đã bị thu hồi' }, 401);
      if (path === '/staff/events/event-1/broadcasts') return reply({ broadcasts: [], hasMore: false, nextSince: new Date().toISOString() });
      if (path === '/staff/events/event-1/assignments') return reply({ assignments: [] });
      if (path === '/staff/events/event-1/stations') return reply({ stations: [] });
      if (path === '/staff/events/event-1/water') return reply({ estimated: true, stations: [{ _id: 'station-1', name: 'Cổng A · 05:00', km: 5, remainingEstimate: 2, supplies: {} }] });
      if (path === '/staff/events/event-1/volunteers') return reply({ applications: decision ? [] : [{ _id: 'app-1', applicant: { fullName: 'Applicant One', email: 'app@test.local', phone: '0900000000' }, desiredRole: 'CHECKIN', status: 'PENDING', createdAt: '2026-01-01' }], total: decision ? 0 : 1, totalPages: 1 });
      if (path === '/staff/events/event-1/volunteers/app-1/review') {
        assert.equal(request.headers()['x-login-code'], 'FIXTURE'); decision = request.postDataJSON();
        return reply({ loginCode: 'APPROVEDFIXTURE', application: { status: 'APPROVED' } });
      }
      if (path === '/staff/events/event-1/search') {
        lookups++; assert.equal(request.headers()['x-login-code'], 'FIXTURE');
        const url = new URL(request.url());
        if (url.searchParams.get('mode') === 'qr') { assert.equal(url.searchParams.get('q'), qr); return reply({ runners: [runner], hasMore: false }); }
        return reply({ runners: [runner, { ...runner, _id: 'reg-2', bibNumber: '21K-002', runnerProfile: { fullName: 'Runner Two', phone: '09••••••02' } }], hasMore: false });
      }
      if (path.endsWith('/checkin') || path.endsWith('/race-kit')) {
        posted.push({ path, body: request.postDataJSON() }); await new Promise(resolve => setTimeout(resolve, 150));
        if (path.endsWith('/race-kit')) { runner.logistics.raceKitIssued = true; runner.logistics.issuedShirtSize = posted.at(-1).body.issuedShirtSize; }
        else runner.logistics.hasCheckedIn = true;
        return reply({ registration: runner, message: 'Thao tác thành công.', alreadyCheckedIn: false, alreadyIssued: false });
      }
      return reply({ message: 'Unexpected fixture route ' + path }, 404);
    });
    await page.goto(base + '/events/staff-fixture/staff/checkin');
    await page.getByRole('button', { name: 'Quét QR bằng camera' }).click();
    await expect(page.getByRole('heading', { name: 'Runner One' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    assert.equal(await page.evaluate(() => cameraTracks.every(t => t.readyState === 'ended')), true);
    assert.equal(posted.length, 0, 'Scan must not write check-in automatically');
    await page.getByRole('button', { name: 'Xác nhận điểm danh', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Đã điểm danh', exact: true })).toBeDisabled();
    assert.equal(posted.length, 1); assert.equal(posted[0].body.registrationId, 'reg-1');
    await page.getByLabel('Tìm người chạy').fill('Runner'); await page.getByRole('button', { name: 'Tra cứu', exact: true }).click();
    await expect(page.getByRole('button', { name: /21K-002/ })).toBeVisible();
    await expect(page.locator('.staff-runner')).toHaveCount(0);
    await page.getByRole('button', { name: /21K-002/ }).click();
    await expect(page.getByRole('heading', { name: 'Runner Two' })).toBeVisible();
    await page.evaluate(() => { cameraDenied = true; });
    await page.getByRole('button', { name: 'Quét QR bằng camera' }).click();
    await expect(page.locator('p[role="alert"]')).toContainText('Chưa được cấp quyền camera');
    assert.equal(await page.getByRole('dialog').evaluate(node => node.scrollWidth > node.clientWidth), false, 'Camera dialog should fit mobile width');
    fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'staff-camera-mobile.png'), fullPage: true });
    await page.getByLabel('Đọc QR từ ảnh').setInputFiles({ name: 'ticket.png', mimeType: 'image/png', buffer: png });
    await expect(page.getByRole('heading', { name: 'Runner One' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const beforeInvalid = lookups;
    await page.getByRole('button', { name: 'Quét QR bằng camera' }).click();
    await expect(page.locator('p[role="alert"]')).toContainText('Chưa được cấp quyền camera');
    await page.getByLabel('Đọc QR từ ảnh').setInputFiles({ name: 'other.png', mimeType: 'image/png', buffer: await QRCode.toBuffer('https://untrusted.example/path', { width: 300 }) });
    await expect(page.locator('p[role="alert"]')).toContainText('không phải QR vé RunFurther'); assert.equal(lookups, beforeInvalid);
    // Đóng trước khi cấp quyền để kiểm luồng camera trả muộn vẫn được dừng.
    await page.evaluate(() => { cameraDenied = false; cameraPending = true; });
    await page.getByRole('button', { name: 'Quét QR bằng camera' }).click();
    await expect.poll(() => page.evaluate(() => typeof releaseCamera)).toBe('function');
    await page.getByRole('button', { name: 'Đóng', exact: true }).click();
    await page.evaluate(() => releaseCamera());
    await expect.poll(() => page.evaluate(() => cameraTracks.every(t => t.readyState === 'ended'))).toBe(true);
    role = 'RACE_KIT';
    await page.goto(base + '/events/staff-fixture/staff/race-kit');
    await page.getByLabel('Tìm người chạy').fill('Runner'); await page.getByRole('button', { name: 'Tra cứu', exact: true }).click();
    await page.getByRole('button', { name: /21K-001/ }).click();
    await page.getByLabel('Size áo cấp phát').selectOption('XL');
    await page.getByRole('button', { name: 'Xác nhận phát race kit' }).click();
    await expect(page.getByRole('button', { name: 'Đã phát race kit', exact: true })).toBeDisabled();
    assert.equal(posted.at(-1).body.issuedShirtSize, 'XL');
    for (const width of [360, 390, 768, 1440]) { await page.setViewportSize({ width, height: 900 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Overflow ' + width); }
    fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'staff-race-kit.png'), fullPage: true });
    role = 'WATER_STATION';
    await page.goto(base + '/events/staff-fixture/staff');
    await expect(page).toHaveURL(base + '/events/staff-fixture/staff/water');
    await expect(page.getByRole('heading', { name: 'Giữ đầy từng ly nước', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Điểm danh', exact: true })).toHaveCount(0);
    await page.goto(base + '/events/staff-fixture/staff/checkin');
    await expect(page.locator('p[role="alert"]')).toContainText('không được phân công');
    await expect(page.getByRole('button', { name: 'Quét QR bằng camera' })).toHaveCount(0);
    role = 'STAFF_MANAGER'; await page.goto(base + '/events/staff-fixture/staff');
    await page.getByRole('button', { name: 'Duyệt đơn', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Vị trí phân công').selectOption('RACE_KIT');
    await page.getByLabel('Điểm tập trung / ca trực', { exact: true }).fill('Gate B at 6 AM');
    await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
    await expect(page.getByText('Mã truy cập vừa cấp — chỉ gửi cho người được duyệt')).toBeVisible();
    assert.equal(decision.assignedRole, 'RACE_KIT'); assert.equal(decision.locationName, 'Gate B at 6 AM');
    active = false; await page.reload(); await expect(page.getByRole('heading', { name: 'Chưa thể mở cổng nhân sự' })).toBeVisible();
    assert.deepEqual(errors, []);
    console.log('PASS: real QR decoding from camera fixture and image, denied permission, invalid QR, late stream cleanup, explicit check-in, multiple matches, kit size, roles, revocation and responsive layout. No production calls.');
  } catch (e) {
    if (page) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'staff-test-failure.png'), fullPage: true }); console.error(await page.locator('body').innerText()); }
    throw e;
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
