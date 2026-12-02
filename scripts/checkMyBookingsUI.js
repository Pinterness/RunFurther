// Kiểm "Vé của tôi" trên /account (P22 task 2): ba nhóm đang giữ chỗ, đã cấp vé, hết hạn / bị từ chối; nút "Tiếp tục
// thanh toán" mở lại đúng đơn ở bước thanh toán; nút "Đặt lại"; đơn hết hạn mở qua link cũ thì báo và để lại form.
// Đối soát chuyển khoản (soát chuyên gia P22): đơn người dùng đã bấm "Tôi đã chuyển khoản" mở lại thì khóa nút trả tiền;
// đơn giải có SePay vừa giữ chỗ (yêu cầu PENDING tạo sẵn, chưa bấm) vẫn trả được; đơn bị từ chối còn hạn ở nhóm giữ chỗ
// kèm lý do; đơn hết giờ khi chuyển khoản còn chờ đối soát thì không có nút "Đặt lại".
// Chạy sau npm run dev:web: node scripts/checkMyBookingsUI.js (API giả, không cần backend).
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const base = process.env.WEB_TEST_URL || 'http://localhost:3000';

// Đơn của giải đã hủy (P23 task 9): không nằm trong Vé của tôi, chỉ mở qua link.
const CANCELLED_EVENT_ID = '64b0000000000000000000cc';
const HOLD_ID = '64b000000000000000000001', OLD_HOLD_ID = '64b000000000000000000002';
const EXPIRED_ID = '64b000000000000000000003', CANCELLED_ID = '64b000000000000000000004', PAID_ID = '64b000000000000000000005';
const PENDING_ID = '64b000000000000000000006', REJECTED_ID = '64b000000000000000000007';
const AUTO_ID = '64b000000000000000000008', REVIEW_EXPIRED_ID = '64b000000000000000000009';
const minutesFromNow = value => new Date(Date.now() + value * 60000).toISOString();
const BOOKED_AT = '2026-11-30T03:15:00.000Z', CLICKED_AT = '2026-11-30T03:17:00.000Z';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [], bookingReads = [], paymentQueries = [];
    page.on('pageerror', error => errors.push(error.message));
    const account = { user: { id: 'runner-1', fullName: 'Nguyễn Minh Anh', email: 'runner@test.local', phone: '0900123456', avatarTheme: 'forest', createdAt: '2025-01-01T00:00:00Z' }, profile: { birthday: '1996-07-14', gender: 'Nữ', nationality: 'Việt Nam', shirtSize: 'M', club: '', emergencyContact: 'Người thân', emergencyPhone: '0900111222' } };
    const race = { _id: 'race-1', name: 'Giải Rừng Thông Đà Lạt', slug: 'dalat-forest', status: 'REGISTRATION_OPEN', dateInfo: { raceDate: '2030-10-20T00:00:00Z' }, location: { city: 'Đà Lạt' } };
    const half = { _id: 'category-1', name: 'Half Marathon', code: '21K', distance: 21, price: 650000, rules: {}, quotaTotal: 500, quotaSold: 0, quotaHold: 0 };
    const fun = { ...half, _id: 'category-2', name: 'Fun run', code: '5K', distance: 5, price: 200000 };
    const ticket = { _id: 'ticket-1', eventId: race, categoryId: half, status: 'CONFIRMED', bibNumber: '21K-0128', qrToken: 'RF-fixture', runnerProfile: { fullName: account.user.fullName }, logistics: {}, payment: { paidAmount: 650000 } };
    const booking = (_id, status, expiresAt, orderCode, extra = {}) => ({ _id, status, expiresAt, orderCode, eventId: race, categoryId: fun, finalAmount: 200000, createdAt: BOOKED_AT, ...extra });
    const bookings = [
      booking(HOLD_ID, 'HOLD', minutesFromNow(7.5), 'RF-GIU-CHO'),
      booking(OLD_HOLD_ID, 'HOLD', minutesFromNow(-2), 'RF-QUA-GIO'),
      booking(EXPIRED_ID, 'EXPIRED', minutesFromNow(-60), 'RF-HET-HAN'),
      booking(CANCELLED_ID, 'CANCELLED', minutesFromNow(-90), 'RF-DA-HUY', { eventId: null }),
      booking(PAID_ID, 'PAID', minutesFromNow(-120), 'RF-DA-TRA'),
      booking(PENDING_ID, 'HOLD', minutesFromNow(6.5), 'RF-CHO-DOI-SOAT'),
      booking(REJECTED_ID, 'HOLD', minutesFromNow(5.5), 'RF-BI-TU-CHOI'),
      booking(AUTO_ID, 'HOLD', minutesFromNow(8.5), 'RF-SEPAY-MOI'),
      booking(REVIEW_EXPIRED_ID, 'EXPIRED', minutesFromNow(-30), 'RF-HET-GIO-CHO-DOI-SOAT'),
    ];
    // Yêu cầu đối soát của chính người dùng. Luồng thủ công tạo yêu cầu lúc bấm nút (sau khi đặt đơn); SePay tạo sẵn
    // yêu cầu PENDING đúng lúc giữ chỗ, bấm nút thì updatedAt tăng.
    const request = (bookingId, status, { createdAt = CLICKED_AT, updatedAt = createdAt, reviewNote = '' } = {}) => ({ kind: 'BOOKING', status, reviewNote, bookingId: { _id: bookingId }, createdAt, updatedAt });
    const payments = [
      request(PENDING_ID, 'PENDING'),
      request(REJECTED_ID, 'REJECTED', { reviewNote: 'Không thấy tiền về tài khoản' }),
      request(AUTO_ID, 'PENDING', { createdAt: BOOKED_AT }),
      request(REVIEW_EXPIRED_ID, 'PENDING'),
      { kind: 'TOPUP', status: 'REJECTED', reviewNote: 'Nạp ví sai nội dung' },
    ];
    let paymentsFail = false, meFail = false;
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url()), path = url.pathname.replace(/^\/api/, ''), method = route.request().method();
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      if (method === 'OPTIONS') return reply({});
      if (path === '/auth/me') return meFail ? reply({ message: 'Máy chủ đang bận.' }, 503) : reply(account);
      if (path === '/wallet/payments') {
        const status = url.searchParams.get('status');
        paymentQueries.push(status);
        return paymentsFail ? reply({ message: 'Chưa tải được danh sách đối soát.' }, 503) : reply({ payments: payments.filter(item => !status || item.status === status) });
      }
      if (path === '/admin/organizer-access') return reply({ application: null });
      if (path === '/notifications') return reply({ notifications: [] });
      if (path === '/registrations/me') return reply({ registrations: [ticket] });
      if (path === '/bookings/me') return reply({ bookings });
      if (path === '/registrations/achievements/me') return reply({ achievements: { completedRaces: 0, totalKm: 0 } });
      if (path === '/wallet') return reply({ wallet: { balance: 0 }, runPoints: { balance: 0 } });
      if (path === '/events/dalat-forest') return reply({ event: { ...race, dateInfo: { ...race.dateInfo, registrationStart: '2020-01-01T00:00:00Z', registrationEnd: '2030-10-01T00:00:00Z' } } });
      if (path === '/events/dalat-forest/categories') return reply({ event: race, categories: [half, fun] });
      // Tài khoản đang giữ chỗ ở giải này (P23): API từ chối giữ chỗ thêm và trả id đơn cũ.
      if (path === '/bookings/hold' && method === 'POST') return reply({ message: 'Bạn đang giữ chỗ ở giải này. Hãy thanh toán đơn đang giữ.', code: 'BOOKING_HOLD_EXISTS', details: { bookingId: HOLD_ID } }, 409);
      const match = path.match(/^\/bookings\/([a-f0-9]{24})$/);
      if (match) {
        bookingReads.push(match[1]);
        if (match[1] === CANCELLED_EVENT_ID) {
          const held = bookings.find(item => item._id === HOLD_ID);
          return reply({ booking: { ...held, _id: CANCELLED_EVENT_ID }, registration: null, bankInfo: null, vietQrUrl: null, transferBlocked: false, automaticConfirmation: false, paymentBlocked: true, paymentBlockedReason: 'EVENT_CANCELLED', holdSecondsRemaining: 300 });
        }
        const found = bookings.find(item => item._id === match[1]);
        if (!found) return reply({ message: 'Booking not found.' }, 404);
        const seconds = Math.max(0, Math.floor((new Date(found.expiresAt) - Date.now()) / 1000));
        const status = found.status === 'HOLD' && seconds === 0 ? 'EXPIRED' : found.status;
        return reply({ booking: { ...found, status }, registration: null, bankInfo: null, vietQrUrl: null, transferBlocked: false, automaticConfirmation: false, paymentBlocked: false, holdSecondsRemaining: seconds });
      }
      return reply({ message: 'Unexpected API ' + path }, 404);
    });
    const walletButton = () => page.getByRole('button', { name: 'Thanh toán bằng số dư ví' });

    await page.goto(base + '/lookup', { waitUntil: 'networkidle' });
    await page.evaluate(user => { localStorage.setItem('rf_token', 'fixture-token'); localStorage.setItem('rf_user', JSON.stringify(user)); }, account.user);
    await page.goto(base + '/account', { waitUntil: 'networkidle' });

    // Ba nhóm theo đúng thứ tự: giữ chỗ ở trên cùng, rồi vé đã cấp, rồi đơn hết hạn / bị từ chối.
    const headings = await page.locator('.runner-content-grid section > h3, .runner-content-grid section > section > h3').allTextContents();
    assert.deepEqual(headings, ['Đang giữ chỗ', 'Đã cấp vé', 'Hết hạn / bị từ chối']);
    // API đối soát được gọi theo từng trạng thái (mỗi lần tối đa 100 bản ghi, gộp chung thì có thể mất bản ghi của đơn).
    assert.deepEqual([...new Set(paymentQueries)].sort(), ['PENDING', 'REJECTED']);

    const holding = page.locator('.booking-group-holding');
    const row = text => holding.locator(':scope > div', { hasText: text });
    await expect(holding.locator(':scope > div')).toHaveCount(4);
    await expect(row('RF-GIU-CHO')).toContainText(/Chưa cấp vé · còn [78] phút/);
    // Đã bấm "Tôi đã chuyển khoản": nhãn chờ xác nhận, nút chỉ còn "Xem đơn".
    await expect(row('RF-CHO-DOI-SOAT')).toContainText('Đã gửi đối soát · chờ xác nhận');
    assert.equal(await row('RF-CHO-DOI-SOAT').getByRole('link', { name: 'Xem đơn' }).getAttribute('href'), `/events/dalat-forest/register?booking=${PENDING_ID}`);
    // SePay vừa giữ chỗ: yêu cầu PENDING tạo sẵn chưa phải "đã gửi", vẫn "Tiếp tục thanh toán".
    await expect(row('RF-SEPAY-MOI')).toContainText(/Chưa cấp vé · còn [89] phút/);
    await expect(row('RF-SEPAY-MOI').getByRole('link', { name: 'Tiếp tục thanh toán' })).toBeVisible();
    // Bị từ chối mà còn hạn: ở lại nhóm giữ chỗ, chỉ còn trả bằng ví, có lý do (màu đỏ của ghi chú phải ăn).
    await expect(row('RF-BI-TU-CHOI')).toContainText('Bị từ chối đối soát · chỉ còn trả bằng ví');
    await expect(row('RF-BI-TU-CHOI')).toContainText('Lý do: Không thấy tiền về tài khoản');
    assert.equal(await row('RF-BI-TU-CHOI').locator('.booking-note').evaluate(element => getComputedStyle(element).color), 'rgb(149, 54, 25)');
    const resume = row('RF-GIU-CHO').getByRole('link', { name: 'Tiếp tục thanh toán' });
    assert.equal(await resume.getAttribute('href'), `/events/dalat-forest/register?booking=${HOLD_ID}`);
    // Nút đọc kèm tên giải của dòng (nhiều dòng cùng chữ "Tiếp tục thanh toán").
    assert.equal(await resume.getAttribute('aria-describedby'), 'booking-' + HOLD_ID);

    await expect(page.locator('.runner-ticket-list')).toContainText('21K-0128');

    // Nhóm đã đóng: HOLD quá giờ, EXPIRED, CANCELLED (giải đã xóa nên không có nút), và đơn hết giờ khi chuyển khoản
    // còn chờ đối soát (không có nút "Đặt lại", dặn liên hệ chủ giải). Đơn PAID và yêu cầu nạp ví không lẫn vào.
    const closed = page.locator('.booking-group-closed');
    await expect(closed.locator(':scope > div')).toHaveCount(4);
    const reviewExpired = closed.locator(':scope > div', { hasText: 'RF-HET-GIO-CHO-DOI-SOAT' });
    await expect(reviewExpired).toContainText('Hết giờ khi chuyển khoản còn chờ đối soát');
    await expect(reviewExpired).toContainText('liên hệ chủ giải để được xác nhận hoặc hoàn tiền');
    await expect(reviewExpired.getByRole('link', { name: 'Đặt lại' })).toHaveCount(0);
    await expect(page.locator('.runner-content-grid')).not.toContainText('Nạp ví sai nội dung');
    await expect(closed).toContainText('RF-QUA-GIO');
    await expect(closed).toContainText('Hết thời gian giữ chỗ');
    await expect(closed).toContainText('Đơn đã hủy');
    await expect(closed).toContainText('Giải không còn hiển thị');
    await expect(page.locator('.runner-content-grid')).not.toContainText('RF-DA-TRA');
    const rebook = closed.getByRole('link', { name: 'Đặt lại' });
    await expect(rebook).toHaveCount(2);
    assert.ok((await rebook.evaluateAll(links => links.map(link => link.getAttribute('href')))).every(href => href === '/events/dalat-forest/register'));
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-account.png', fullPage: true });

    // Tiếp tục thanh toán: vào thẳng bước 2 của đúng đơn, chỉ đọc đúng một đơn đó.
    await resume.click();
    await page.waitForURL(`**/events/dalat-forest/register?booking=${HOLD_ID}`);
    await expect(page.getByText('Đang giữ chỗ cự ly cho bạn')).toBeVisible();
    await expect(page.locator('.checkout-timer')).toHaveText(/0[67]:\d\d/);
    assert.deepEqual(bookingReads, [HOLD_ID]);
    await expect(walletButton()).toBeEnabled();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-resume.png', fullPage: true });

    // Đơn đã bấm "Tôi đã chuyển khoản": vẫn mở màn thanh toán nhưng khóa cả hai nút trả tiền, báo đang chờ đối soát.
    await page.goto(base + `/events/dalat-forest/register?booking=${PENDING_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Đã gửi yêu cầu đối soát. Vui lòng không chuyển tiền lần nữa')).toBeVisible();
    await expect(walletButton()).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Đang chờ chủ giải đối soát' })).toBeDisabled();

    // SePay vừa giữ chỗ: không khóa, không báo "đã gửi".
    await page.goto(base + `/events/dalat-forest/register?booking=${AUTO_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Đang giữ chỗ cự ly cho bạn')).toBeVisible();
    await expect(walletButton()).toBeEnabled();
    await expect(page.getByText('Đã gửi yêu cầu đối soát')).toHaveCount(0);

    // Đơn bị từ chối: báo lý do của chủ giải, ví vẫn trả được.
    await page.goto(base + `/events/dalat-forest/register?booking=${REJECTED_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Chủ giải đã từ chối đối soát chuyển khoản của đơn này (lý do: Không thấy tiền về tài khoản).')).toBeVisible();
    await expect(walletButton()).toBeEnabled();

    // Hết giờ khi chuyển khoản còn chờ đối soát: không mời đặt lại, dặn liên hệ chủ giải.
    await page.goto(base + `/events/dalat-forest/register?booking=${REVIEW_EXPIRED_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Đơn RF-HET-GIO-CHO-DOI-SOAT đã hết giờ giữ chỗ khi chuyển khoản còn chờ đối soát.')).toBeVisible();
    await expect(page.getByText('Bạn có thể đặt lại bằng form bên dưới')).toHaveCount(0);

    // Không đọc được danh sách đối soát: không mở màn thanh toán (thà dừng còn hơn để trả hai lần).
    paymentsFail = true;
    await page.goto(base + `/events/dalat-forest/register?booking=${HOLD_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Chưa tải được danh sách đối soát.')).toBeVisible();
    await expect(page.getByText('Đang giữ chỗ cự ly cho bạn')).toHaveCount(0);
    // Đứng đúng link của đơn đang giữ mà mở đơn lỗi, rồi bấm giữ chỗ: báo cần tải lại trang, không im lặng.
    await page.getByRole('button', { name: 'Giữ chỗ & thanh toán', exact: true }).click();
    await expect(page.getByText('Bạn đang giữ chỗ ở giải này. Hãy thanh toán đơn đang giữ. Tải lại trang để mở đơn đang giữ.')).toBeVisible();
    paymentsFail = false;

    // Hồ sơ tải lỗi (/auth/me 503) vẫn mở lại được đơn, vì đọc đơn chỉ cần token.
    meFail = true;
    await page.goto(base + `/events/dalat-forest/register?booking=${HOLD_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Đang giữ chỗ cự ly cho bạn')).toBeVisible();
    meFail = false;

    // Link cũ của đơn đã hết hạn: báo rõ và để lại form đặt vé.
    await page.goto(base + `/events/dalat-forest/register?booking=${EXPIRED_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Đơn RF-HET-HAN đã hết thời gian giữ chỗ hoặc đã hủy. Bạn có thể đặt lại bằng form bên dưới.')).toBeVisible();
    await expect(page.getByText('Đang giữ chỗ cự ly cho bạn')).toHaveCount(0);

    // Bấm đặt lại khi tài khoản còn một đơn đang giữ ở giải này (tab khác): trang mở lại đúng đơn đó ở bước thanh toán.
    await page.getByRole('button', { name: 'Giữ chỗ & thanh toán', exact: true }).click();
    await page.waitForURL(url => url.search === `?booking=${HOLD_ID}`);
    await expect(page.getByText('Đang giữ chỗ cự ly cho bạn')).toBeVisible();

    // Giải đã hủy khi đơn còn giữ chỗ: báo đúng lý do (trước đây luôn ghi "bị ẩn hoặc tạm ngừng") và khóa nút trả tiền.
    await page.goto(base + `/events/dalat-forest/register?booking=${CANCELLED_EVENT_ID}`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Giải đã hủy. Không chuyển tiền; liên hệ chủ giải nếu bạn đã thanh toán.')).toBeVisible();
    await expect(walletButton()).toBeDisabled();

    // Mã đơn không thuộc tài khoản: 404 thành câu tiếng Việt. Mã sai định dạng thì không gọi API.
    await page.goto(base + '/events/dalat-forest/register?booking=64b0000000000000000000ff', { waitUntil: 'networkidle' });
    await expect(page.getByText('Không tìm thấy đơn này trong tài khoản của bạn.')).toBeVisible();
    const before = bookingReads.length;
    await page.goto(base + '/events/dalat-forest/register?booking=../../admin', { waitUntil: 'networkidle' });
    assert.equal(bookingReads.length, before, 'Mã đơn sai định dạng không được gọi API');

    // Khách (chưa đăng nhập) mở link đơn: link đăng nhập giữ ?booking= để đăng nhập xong mở lại đúng đơn.
    await page.evaluate(() => { localStorage.removeItem('rf_token'); localStorage.removeItem('rf_user'); });
    await page.goto(base + `/events/dalat-forest/register?booking=${HOLD_ID}`, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('#main-content').getByRole('link', { name: 'Đăng nhập', exact: true }).getAttribute('href'), '/login?next=' + encodeURIComponent(`/events/dalat-forest/register?booking=${HOLD_ID}`));
    await page.evaluate(user => { localStorage.setItem('rf_token', 'fixture-token'); localStorage.setItem('rf_user', JSON.stringify(user)); }, account.user);

    // Điện thoại 400px: không cuộn ngang, nút vẫn bấm được.
    await page.setViewportSize({ width: 400, height: 860 });
    await page.goto(base + '/account', { waitUntil: 'networkidle' });
    await expect(page.locator('.booking-group-holding')).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Trang /account cuộn ngang ở 400px');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-mobile.png', fullPage: true });

    if (errors.length) throw new Error('Lỗi trang: ' + errors.join(' | '));
    console.log('PASS: ba nhóm đúng thứ tự, số phút giữ chỗ, đơn HOLD quá giờ vào nhóm hết hạn, đơn đã trả không lặp, "Tiếp tục thanh toán" vào thẳng bước 2 đúng đơn, đơn đã bấm chuyển khoản khóa nút trả tiền, đơn SePay vừa giữ chỗ vẫn trả được, đơn bị từ chối còn hạn ở nhóm giữ chỗ kèm lý do, hết giờ khi chờ đối soát không có "Đặt lại", API đối soát gọi theo trạng thái và lỗi thì không mở thanh toán, hồ sơ lỗi vẫn mở đơn, khách giữ ?booking= khi đăng nhập, "Đặt lại", link đơn hết hạn và đơn lạ báo tiếng Việt, đặt lại khi còn đơn đang giữ thì mở lại đơn đó, giải đã hủy báo đúng lý do, mã sai định dạng không gọi API, 400px không cuộn ngang (API giả).');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
