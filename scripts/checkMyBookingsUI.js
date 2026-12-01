// Kiểm "Vé của tôi" trên /account (P22 task 2): ba nhóm đang giữ chỗ, đã cấp vé, hết hạn / đã hủy; nút "Tiếp tục
// thanh toán" mở lại đúng đơn ở bước thanh toán; nút "Đặt lại"; đơn hết hạn mở qua link cũ thì báo và để lại form.
// Chạy sau npm run dev:web: node scripts/checkMyBookingsUI.js (API giả, không cần backend).
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const base = process.env.WEB_TEST_URL || 'http://localhost:3000';

const HOLD_ID = '64b000000000000000000001', OLD_HOLD_ID = '64b000000000000000000002';
const EXPIRED_ID = '64b000000000000000000003', CANCELLED_ID = '64b000000000000000000004', PAID_ID = '64b000000000000000000005';
const minutesFromNow = value => new Date(Date.now() + value * 60000).toISOString();

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [], bookingReads = [];
    page.on('pageerror', error => errors.push(error.message));
    const account = { user: { id: 'runner-1', fullName: 'Nguyễn Minh Anh', email: 'runner@test.local', phone: '0900123456', avatarTheme: 'forest', createdAt: '2025-01-01T00:00:00Z' }, profile: { birthday: '1996-07-14', gender: 'Nữ', nationality: 'Việt Nam', shirtSize: 'M', club: '', emergencyContact: 'Người thân', emergencyPhone: '0900111222' } };
    const race = { _id: 'race-1', name: 'Giải Rừng Thông Đà Lạt', slug: 'dalat-forest', status: 'REGISTRATION_OPEN', dateInfo: { raceDate: '2030-10-20T00:00:00Z' }, location: { city: 'Đà Lạt' } };
    const half = { _id: 'category-1', name: 'Half Marathon', code: '21K', distance: 21, price: 650000, rules: {}, quotaTotal: 500, quotaSold: 0, quotaHold: 0 };
    const fun = { ...half, _id: 'category-2', name: 'Fun run', code: '5K', distance: 5, price: 200000 };
    const ticket = { _id: 'ticket-1', eventId: race, categoryId: half, status: 'CONFIRMED', bibNumber: '21K-0128', qrToken: 'RF-fixture', runnerProfile: { fullName: account.user.fullName }, logistics: {}, payment: { paidAmount: 650000 } };
    const booking = (_id, status, expiresAt, orderCode, extra = {}) => ({ _id, status, expiresAt, orderCode, eventId: race, categoryId: fun, finalAmount: 200000, createdAt: '2026-11-30T03:15:00Z', ...extra });
    const bookings = [
      booking(HOLD_ID, 'HOLD', minutesFromNow(7.5), 'RF-GIU-CHO'),
      booking(OLD_HOLD_ID, 'HOLD', minutesFromNow(-2), 'RF-QUA-GIO'),
      booking(EXPIRED_ID, 'EXPIRED', minutesFromNow(-60), 'RF-HET-HAN'),
      booking(CANCELLED_ID, 'CANCELLED', minutesFromNow(-90), 'RF-DA-HUY', { eventId: null }),
      booking(PAID_ID, 'PAID', minutesFromNow(-120), 'RF-DA-TRA'),
    ];
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url()), path = url.pathname.replace(/^\/api/, ''), method = route.request().method();
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      if (method === 'OPTIONS') return reply({});
      if (path === '/auth/me') return reply(account);
      if (path === '/admin/organizer-access') return reply({ application: null });
      if (path === '/notifications') return reply({ notifications: [] });
      if (path === '/registrations/me') return reply({ registrations: [ticket] });
      if (path === '/bookings/me') return reply({ bookings });
      if (path === '/registrations/achievements/me') return reply({ achievements: { completedRaces: 0, totalKm: 0 } });
      if (path === '/wallet') return reply({ wallet: { balance: 0 }, runPoints: { balance: 0 } });
      if (path === '/events/dalat-forest') return reply({ event: { ...race, dateInfo: { ...race.dateInfo, registrationStart: '2020-01-01T00:00:00Z', registrationEnd: '2030-10-01T00:00:00Z' } } });
      if (path === '/events/dalat-forest/categories') return reply({ event: race, categories: [half, fun] });
      const match = path.match(/^\/bookings\/([a-f0-9]{24})$/);
      if (match) {
        bookingReads.push(match[1]);
        const found = bookings.find(item => item._id === match[1]);
        if (!found) return reply({ message: 'Booking not found.' }, 404);
        const seconds = Math.max(0, Math.floor((new Date(found.expiresAt) - Date.now()) / 1000));
        const status = found.status === 'HOLD' && seconds === 0 ? 'EXPIRED' : found.status;
        return reply({ booking: { ...found, status }, registration: null, bankInfo: null, vietQrUrl: null, transferBlocked: false, automaticConfirmation: false, paymentBlocked: false, holdSecondsRemaining: seconds });
      }
      return reply({ message: 'Unexpected API ' + path }, 404);
    });

    await page.goto(base + '/lookup', { waitUntil: 'networkidle' });
    await page.evaluate(user => { localStorage.setItem('rf_token', 'fixture-token'); localStorage.setItem('rf_user', JSON.stringify(user)); }, account.user);
    await page.goto(base + '/account', { waitUntil: 'networkidle' });

    // Ba nhóm theo đúng thứ tự: giữ chỗ ở trên cùng, rồi vé đã cấp, rồi đơn hết hạn / đã hủy.
    const headings = await page.locator('.runner-content-grid section > h3, .runner-content-grid section > section > h3').allTextContents();
    assert.deepEqual(headings, ['Đang giữ chỗ', 'Đã cấp vé', 'Hết hạn / đã hủy']);

    const holding = page.locator('.booking-group-holding');
    await expect(holding.locator(':scope > div')).toHaveCount(1);
    await expect(holding).toContainText('RF-GIU-CHO');
    await expect(holding).toContainText(/Chưa cấp vé · còn [78] phút/);
    const resume = holding.getByRole('link', { name: 'Tiếp tục thanh toán' });
    assert.equal(await resume.getAttribute('href'), `/events/dalat-forest/register?booking=${HOLD_ID}`);

    await expect(page.locator('.runner-ticket-list')).toContainText('21K-0128');

    // Đơn HOLD đã quá giờ hiện ở nhóm hết hạn; đơn PAID không lặp lại ở nhóm nào; giải đã xóa thì không có nút.
    const closed = page.locator('.booking-group-closed');
    await expect(closed.locator(':scope > div')).toHaveCount(3);
    await expect(closed).toContainText('RF-QUA-GIO');
    await expect(closed).toContainText('Hết thời gian giữ chỗ');
    await expect(closed).toContainText('Đơn đã hủy');
    await expect(closed).toContainText('Giải không còn hiển thị');
    await expect(page.locator('.runner-content-grid')).not.toContainText('RF-DA-TRA');
    const rebook = closed.getByRole('link', { name: 'Đặt lại' });
    await expect(rebook).toHaveCount(2);
    assert.deepEqual(await rebook.evaluateAll(links => links.map(link => link.getAttribute('href'))), ['/events/dalat-forest/register', '/events/dalat-forest/register']);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-account.png', fullPage: true });

    // Tiếp tục thanh toán: vào thẳng bước 2 của đúng đơn, chỉ đọc đúng một đơn đó.
    await resume.click();
    await page.waitForURL(`**/events/dalat-forest/register?booking=${HOLD_ID}`);
    await expect(page.getByText('Đang giữ chỗ cự ly cho bạn')).toBeVisible();
    await expect(page.locator('.checkout-timer')).toHaveText(/0[67]:\d\d/);
    assert.deepEqual(bookingReads, [HOLD_ID]);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-resume.png', fullPage: true });

    // Link cũ của đơn đã hết hạn: báo rõ và để lại form đặt vé.
    await page.goto(base + `/events/dalat-forest/register?booking=${EXPIRED_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Đơn RF-HET-HAN đã hết thời gian giữ chỗ hoặc đã hủy. Bạn có thể đặt lại bằng form bên dưới.')).toBeVisible();
    await expect(page.getByText('Đang giữ chỗ cự ly cho bạn')).toHaveCount(0);

    // Mã đơn không thuộc tài khoản: 404 thành câu tiếng Việt. Mã sai định dạng thì không gọi API.
    await page.goto(base + '/events/dalat-forest/register?booking=64b0000000000000000000ff', { waitUntil: 'networkidle' });
    await expect(page.getByText('Không tìm thấy đơn này trong tài khoản của bạn.')).toBeVisible();
    const before = bookingReads.length;
    await page.goto(base + '/events/dalat-forest/register?booking=../../admin', { waitUntil: 'networkidle' });
    assert.equal(bookingReads.length, before, 'Mã đơn sai định dạng không được gọi API');

    // Điện thoại 400px: không cuộn ngang, nút vẫn bấm được.
    await page.setViewportSize({ width: 400, height: 860 });
    await page.goto(base + '/account', { waitUntil: 'networkidle' });
    await expect(page.locator('.booking-group-holding')).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Trang /account cuộn ngang ở 400px');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-mobile.png', fullPage: true });

    if (errors.length) throw new Error('Lỗi trang: ' + errors.join(' | '));
    console.log('PASS: ba nhóm đúng thứ tự, số phút giữ chỗ, đơn HOLD quá giờ vào nhóm hết hạn, đơn đã trả không lặp, "Tiếp tục thanh toán" vào thẳng bước 2 đúng đơn, "Đặt lại", link đơn hết hạn và đơn lạ báo tiếng Việt, mã sai định dạng không gọi API, 400px không cuộn ngang (API giả).');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
