// API giả theo hợp đồng P30 A; không kết nối MongoDB và không tự bật next dev.
const { chromium, expect, assert, WEB, ids, fixture, screenshots, checkContrast } = require('./checkRaceOpsUIHelpers.cjs');
async function main() {
  checkContrast(); if (process.argv.includes('--contrast')) return;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
    const state = await fixture(page, 'EVENT_ADMIN'), at = new Date().toISOString();
    const kinds = ['WATER_STATION', 'MEDICAL', 'TIMING', 'CHECKPOINT', 'MARSHAL', 'VOLUNTEER'];
    state.stations = kinds.map((kind, i) => ({ _id: (i + 10).toString(16).padStart(24, '0'), eventId: ids.event, name: ['Nước', 'Y tế', 'Vạch đích', 'Kiểm soát', 'Điều phối', 'Hỗ trợ'][i], kind, km: i === 2 ? 21 : i * 3 }));
    const base = { eventId: ids.event, accountId: ids.account, role: 'WATER_STATION', stationId: state.stations[0]._id, severity: 'HIGH', status: 'OPEN', acknowledgedBy: null, acknowledgedAt: null, closedBy: null, closedAt: null, createdAt: at, updatedAt: at };
    state.reports.push({ ...base, _id: ids.report, clientId: '11111111-1111-4111-8111-111111111111', kind: 'URGENT', payload: { reason: 'Cần trợ giúp tại trạm nước' } },
      { ...base, _id: '1'.repeat(24), clientId: '22222222-2222-4222-8222-222222222222', kind: 'DNF_PENDING', bibNumber: '21K-0001', registrationId: '9'.repeat(24), payload: { reason: 'Tự bỏ cuộc' } },
      { ...base, _id: '2'.repeat(24), clientId: '33333333-3333-4333-8333-333333333333', kind: 'SWEEP', severity: 'LOW', payload: { reason: 'Xe chốt cuối đã qua' } });
    await page.goto(WEB + '/events/p30-ui/staff/ops');
    await expect(page.getByRole('heading', { name: 'Phòng điều hành', exact: true })).toBeVisible();
    await expect(page.getByLabel('Thống kê ngày đua')).toContainText('58');
    await expect(page.getByLabel('Thống kê ngày đua')).toContainText('Bỏ cuộc (DNF) chờ xác nhận chưa bị trừ');
    await expect(page).toHaveTitle(/BÁO KHẨN/);
    await page.getByRole('button', { name: 'Bật âm báo', exact: true }).click();
    await expect(page.getByRole('img', { name: /Dải km các trạm/ })).toBeVisible();
    await expect(page.getByText('Xe chốt cuối đã qua Nước · km 0', { exact: true })).toBeVisible();
    await screenshots(page, 'task-9');
    const stream = page.getByLabel('Dòng sự kiện', { exact: true });
    await page.getByRole('combobox', { name: 'Lọc mức độ', exact: true }).selectOption('LOW');
    await expect(stream.getByText('Cần trợ giúp tại trạm nước', { exact: true })).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Lọc mức độ', exact: true }).selectOption('HIGH');
    await page.getByRole('combobox', { name: 'Lọc theo trạm', exact: true }).selectOption(state.stations[0]._id);
    const urgent = stream.locator(`[data-report-id="${ids.report}"]`);
    state.reports[0].acknowledgedByName = 'Lan điều hành'; state.reports[0].acknowledgedAt = at;
    await urgent.getByRole('button', { name: 'Đã nhận', exact: true }).click();
    await expect(urgent.getByRole('heading')).toContainText('Đã nhận', { timeout: 20000 });
    await expect(urgent).toContainText('Đã nhận: Lan điều hành, lúc');
    state.reports[0].closedByName = 'Bình chủ giải'; state.reports[0].closedAt = at;
    await urgent.getByRole('button', { name: 'Đóng', exact: true }).click();
    await expect(urgent.getByRole('heading')).toContainText('Đã đóng', { timeout: 20000 });
    await expect(urgent).toContainText('Đã đóng: Bình chủ giải, lúc');
    await expect(page).not.toHaveTitle(/BÁO KHẨN/);
    await page.getByRole('combobox', { name: 'Đối tượng nhận', exact: true }).selectOption('MEDICAL');
    await page.getByLabel('Nội dung bảng tin', { exact: true }).fill('Đội y tế kiểm tra trạm nước');
    await page.getByRole('button', { name: 'Gửi bảng tin', exact: true }).click();
    await expect.poll(() => state.broadcasts.length).toBe(1);
    assert.deepEqual(state.broadcasts[0].audience, ['MEDICAL']);
    const dnf = page.getByLabel('Bỏ cuộc (DNF) chờ xác nhận', { exact: true });
    page.once('dialog', dialog => dialog.accept());
    await dnf.getByRole('button', { name: 'Xác nhận DNF', exact: true }).click();
    await expect(dnf.getByText('Không có báo cáo DNF đang chờ.', { exact: true })).toBeVisible({ timeout: 20000 });
    const confirm = state.commands.find(row => row.path.endsWith('/confirm-dnf'));
    assert.deepEqual(Object.keys(confirm.body), ['clientId']);
    state.role = 'STAFF_MANAGER'; state.reports[1].status = 'OPEN';
    await page.reload();
    await expect(page.getByLabel('Bỏ cuộc (DNF) chờ xác nhận', { exact: true })).toContainText('Chỉ Chủ giải có quyền xác nhận DNF');
    await expect(page.getByRole('button', { name: 'Xác nhận DNF', exact: true })).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    state.reports[0].status = 'OPEN'; await page.reload();
    const alertDot = page.locator('circle').filter({ hasNot: page.locator('text') });
    // Trạm tải bất đồng bộ sau reload, phải chờ chứ không đếm ngay.
    await expect.poll(() => alertDot.count()).toBeGreaterThan(0);
    assert.equal(await page.locator('circle[class]').first().evaluate(node => getComputedStyle(node).animationName), 'none');
    await expect(page.getByLabel('Thống kê ngày đua')).toContainText('58');
    await expect(page.getByLabel('Thống kê ngày đua')).toContainText('Bỏ cuộc (DNF) đã xác nhận');
    const now = Date.now();
    for (const report of state.reports.filter(row => row.kind === 'SWEEP')) report.occurredAt = new Date(now - 120000).toISOString();
    state.reports.push({ ...base, _id: '3'.repeat(24), kind: 'SWEEP', stationId: state.stations[0]._id, occurredAt: new Date(now - 60000).toISOString(), createdAt: new Date(now).toISOString() },
      { ...base, _id: '4'.repeat(24), kind: 'SWEEP', stationId: state.stations[2]._id, occurredAt: new Date(now - 30000).toISOString(), createdAt: new Date(now - 20000).toISOString() });
    await page.reload();
    await expect(page.getByText('Xe chốt cuối đã qua Vạch đích · km 21', { exact: true })).toBeVisible();
    await screenshots(page, 'sua-hoi-dong-ops', '.codex-scratch/p30-a');
    await page.clock.install();
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
    const before = state.statsRequests; await page.clock.fastForward(30000); assert.equal(state.statsRequests, before, 'Tab ẩn không được thăm dò');
    assert.deepEqual(errors, []);
    console.log('PASS: Task 9 · stats đúng hợp đồng, sơ đồ 6 bản sắc, sweep, lọc, ack/close, DNF theo quyền, bảng tin theo vai trò, giảm chuyển động và dừng polling tab ẩn.');
    const context = await browser.newContext(), nav = await context.newPage();
    const navState = await fixture(nav, 'STAFF_MANAGER');
    await nav.goto(WEB + '/events/p30-ui/staff-login');
    await nav.getByLabel('Mã nhân sự', { exact: true }).fill('FIXTURE');
    await nav.getByRole('button', { name: 'Đăng Nhập Vào Trạm', exact: true }).click();
    await expect(nav).toHaveURL(/\/staff\/ops$/);
    await nav.goto(WEB + '/events/p30-ui/staff');
    await expect(nav.getByRole('heading', { name: 'Phân công của tôi', exact: true })).toBeVisible();
    await nav.getByRole('link', { name: 'Phòng điều hành', exact: true }).click();
    await expect(nav).toHaveURL(/\/staff\/ops$/);
    navState.role = 'TIMING'; await nav.goto(WEB + '/events/p30-ui/staff');
    // Task 8 đã có màn Tính giờ nên vai trò TIMING vào "Phân công của tôi" là chuyển thẳng tới màn trạm.
    await expect(nav).toHaveURL(/\/staff\/timing$/);
    // Phần B đã có màn Y tế riêng và yêu cầu tài khoản cá nhân, nên kỳ vọng cũ ở trang phân công không còn đúng.
    navState.role = 'MEDICAL';
    await nav.evaluate(() => { sessionStorage.removeItem('rf_staff'); localStorage.setItem('rf_token', 'fixture-medic-token'); });
    await nav.route('**/api/staff/events/*/medical/**', route => {
      const part = new URL(route.request().url()).pathname.split('/medical/')[1];
      const data = { cases: { cases: [], hasMore: false }, stats: { stats: [] }, retention: { days: 90 } };
      return route.fulfill({ json: data[part] || {}, status: data[part] ? 200 : 404 });
    });
    await nav.route('**/api/staff/events/*/health-alerts*', route => route.fulfill({ json: { reports: [], hasMore: false } }));
    await nav.goto(WEB + '/events/p30-ui/staff');
    await expect(nav).toHaveURL(/\/staff\/medical$/);
    await expect(nav.getByRole('form', { name: 'Mở ca y tế', exact: true })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Phòng điều hành', exact: true })).toHaveCount(0);
    await nav.evaluate(() => localStorage.setItem('rf_token', 'fixture-owner-token'));
    await nav.goto(WEB + '/organizer/events/' + ids.event);
    const opsLink = nav.getByRole('link', { name: 'Mở Phòng điều hành ngày đua', exact: true });
    await expect(opsLink).toHaveAttribute('href', '/events/p30-ui/staff/ops');
    navState.role = 'EVENT_ADMIN'; await opsLink.click();
    await expect(nav.getByRole('heading', { name: 'Phòng điều hành', exact: true })).toBeVisible();
    assert.equal(await nav.evaluate(() => sessionStorage.getItem('rf_staff')), null);
    await context.close();
    console.log('PASS: Task 10 · đăng nhập theo session, giữ trang duyệt tình nguyện viên, có link ops, TIMING chuyển thẳng tới màn Tính giờ, không chuyển tới màn phần B chưa có.');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
