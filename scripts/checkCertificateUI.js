// Kiểm chứng nhận hoàn thành (P22 task 4): chủ vé thấy chứng nhận; người khác bị chặn; vé chưa có kết quả hiện câu
// giải thích; khách được mời đăng nhập; thẻ vé ở /account có link "Xem chứng nhận"; bản in ra đúng một trang A4 ngang
// (kể cả tên dài) và không in header, footer, khung Hỗ trợ.
// Chạy sau npm run dev:web: node scripts/checkCertificateUI.js (API giả, không cần backend).
// Đặt SHOT=<đường dẫn không đuôi> để lưu ảnh chụp và file PDF.
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const base = process.env.WEB_TEST_URL || 'http://localhost:3000';

const OWN = '64c0000000000000000000a1', LONG = '64c0000000000000000000a2', OTHER = '64c0000000000000000000b1';
const PENDING = '64c0000000000000000000c1', CANCELLED = '64c0000000000000000000d1';
const EVENT_CANCELLED = '64c0000000000000000000e1';
const race = { _id: 'race-1', name: 'Giải Chạy Đêm Phố Cổ Hội An', slug: 'hoi-an-night', status: 'COMPLETED', dateInfo: { raceDate: '2026-11-15T00:00:00Z' }, location: { venue: 'Quảng trường sông Hoài', city: 'Hội An' } };
const half = { _id: 'category-1', name: 'Half Marathon', code: '21K', distance: 21, price: 650000 };
const registration = (_id, extra = {}) => ({
  _id, userId: 'runner-1', eventId: race, categoryId: half, status: 'KIT_COLLECTED', bibNumber: '21K-0128', qrToken: 'RF-fixture',
  runnerProfile: { fullName: 'Trần Thị Bích Ngọc' }, logistics: { shirtSize: 'M' },
  finishResult: { chipTime: '1:52:07', overallRank: 128, categoryRank: 14, genderRank: 9 }, ...extra,
});
const registrations = {
  [OWN]: registration(OWN),
  [LONG]: registration(LONG, {
    runnerProfile: { fullName: 'Công Tôn Nữ Hoàng Thị Phương Thảo Nguyễn Ngọc Huyền Trân' },
    eventId: { ...race, name: 'Giải Bán Marathon Quốc Tế Vượt Đèo Hải Vân Mùa Thu Lần Thứ Mười Hai Năm 2026', location: { venue: 'Công viên Biển Đông, đường Võ Nguyên Giáp', city: 'Đà Nẵng' } },
    finishResult: { chipTime: '12:05:09' },
  }),
  [PENDING]: registration(PENDING, { bibNumber: '10K-0042', finishResult: null }),
  [CANCELLED]: registration(CANCELLED, { status: 'CANCELLED' }),
  // Giải bị hủy nhưng vé vẫn CONFIRMED và có chip time: GET /registrations/:id trả kèm status của giải.
  [EVENT_CANCELLED]: registration(EVENT_CANCELLED, { eventId: { ...race, status: 'CANCELLED' } }),
};
const pdfPages = buffer => (buffer.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [], reads = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url()), path = url.pathname.replace(/^\/api/, ''), method = route.request().method();
      const reply = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      if (method === 'OPTIONS') return reply({});
      if (path === '/auth/me') return reply({ user: { id: 'runner-1', fullName: 'Trần Thị Bích Ngọc', email: 'ngoc@test.local', createdAt: '2025-01-01T00:00:00Z' }, profile: {} });
      if (path === '/admin/organizer-access') return reply({ application: null });
      if (path === '/notifications') return reply({ notifications: [] });
      if (path === '/registrations/me') return reply({ registrations: [registrations[OWN], registrations[PENDING]] });
      if (path === '/bookings/me') return reply({ bookings: [] });
      if (path === '/registrations/achievements/me') return reply({ achievements: { completedRaces: 1, totalKm: 21 } });
      if (path === '/wallet') return reply({ wallet: { balance: 0 }, runPoints: { balance: 0 } });
      const match = path.match(/^\/registrations\/([a-f0-9]{24})$/);
      if (match) {
        reads.push(match[1]);
        // Backend thật trả cùng 404 cho vé của người khác và vé không tồn tại.
        if (match[1] === OTHER) return reply({ message: 'Không tìm thấy vé này trong tài khoản của bạn.' }, 404);
        return registrations[match[1]] ? reply({ registration: registrations[match[1]] }) : reply({ message: 'Không tìm thấy vé này trong tài khoản của bạn.' }, 404);
      }
      return reply({ message: 'Unexpected API ' + path }, 404);
    });
    const open = id => page.goto(base + '/certificate/' + id, { waitUntil: 'networkidle' });

    // Khách: mời đăng nhập, quay lại đúng chứng nhận; không gọi API vé.
    await open(OWN);
    await expect(page.getByRole('heading', { name: 'Đăng nhập để xem chứng nhận' })).toBeVisible();
    assert.equal(await page.locator('#main-content').getByRole('link', { name: 'Đăng nhập', exact: true }).getAttribute('href'), '/login?next=%2Fcertificate%2F' + OWN);
    assert.equal(reads.length, 0);

    await page.evaluate(() => { localStorage.setItem('rf_token', 'fixture-token'); localStorage.setItem('rf_user', JSON.stringify({ id: 'runner-1', fullName: 'Trần Thị Bích Ngọc', systemRole: 'RUNNER' })); });

    // Thẻ vé: vé có chip time có link chứng nhận, vé chưa có kết quả thì không.
    await page.goto(base + '/account', { waitUntil: 'networkidle' });
    const certificateLinks = page.getByRole('link', { name: 'Xem chứng nhận' });
    await expect(certificateLinks).toHaveCount(1);
    assert.equal(await certificateLinks.getAttribute('href'), '/certificate/' + OWN);
    await expect(page.locator('.runner-ticket').first()).toContainText('Thời gian chip 1:52:07');

    // Chủ vé: đủ nội dung, tiếng Việt có dấu, nút in gọi window.print.
    await certificateLinks.click();
    await page.waitForURL('**/certificate/' + OWN);
    const sheet = page.locator('.certificate-sheet');
    await expect(sheet.locator('.certificate-runner')).toHaveText('Trần Thị Bích Ngọc');
    await expect(sheet.locator('.certificate-event')).toHaveText('Giải Chạy Đêm Phố Cổ Hội An');
    await expect(sheet).toContainText('đã hoàn thành cự ly Half Marathon (21 km) tại');
    await expect(sheet).toContainText('15/11/2026 · Quảng trường sông Hoài, Hội An');
    const stats = await sheet.locator('.certificate-stat').evaluateAll(items => items.map(item => [item.querySelector('dt').textContent, item.querySelector('dd').textContent]));
    assert.deepEqual(stats, [['Thời gian chip', '1:52:07'], ['Hạng chung', '128'], ['Hạng cự ly', '14'], ['Hạng giới tính', '9'], ['BIB', '21K-0128']]);
    await expect(sheet).toContainText('/events/hoi-an-night/results?search=21K-0128');
    await expect(page).toHaveTitle(/Chứng nhận hoàn thành · Trần Thị Bích Ngọc · Giải Chạy Đêm Phố Cổ Hội An/);
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
    await page.getByRole('button', { name: 'In / Lưu PDF' }).click();
    assert.equal(await page.evaluate(() => window.__printed), 1);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-screen.png', fullPage: true });

    // Bản in: chỉ còn tờ chứng nhận, không tràn nội dung, PDF đúng một trang. Thử cả tên người và tên giải rất dài.
    for (const id of [OWN, LONG]) {
      await page.emulateMedia({ media: 'screen' });
      await open(id);
      await expect(sheet).toBeVisible();
      await page.emulateMedia({ media: 'print' });
      const printed = await page.evaluate(() => {
        const visible = selector => [...document.querySelectorAll(selector)].some(element => getComputedStyle(element).display !== 'none');
        const sheetElement = document.querySelector('.certificate-sheet');
        return { header: visible('.app-shell > header, .site-header'), footer: visible('.app-shell > footer'), toolbar: visible('.certificate-toolbar'), overflow: sheetElement.scrollHeight - sheetElement.clientHeight };
      });
      assert.deepEqual(printed, { header: false, footer: false, toolbar: false, overflow: 0 }, 'bản in ' + id);
      const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
      assert.equal(pdfPages(pdf), 1, 'PDF phải đúng một trang: ' + id);
      if (process.env.SHOT) { fs.writeFileSync(`${process.env.SHOT}-${id.slice(-2)}.pdf`, pdf); await page.screenshot({ path: `${process.env.SHOT}-print-${id.slice(-2)}.png` }); }
    }
    await page.emulateMedia({ media: 'screen' });

    // Người khác (API 403) và mã không tồn tại (404): cùng một câu chặn, không lộ nội dung.
    for (const id of [OTHER, '64c0000000000000000000ff']) {
      await open(id);
      await expect(page.getByRole('heading', { name: 'Không xem được chứng nhận này' })).toBeVisible();
      await expect(page.locator('.certificate-sheet')).toHaveCount(0);
    }
    // Mã sai định dạng: chặn luôn, không gọi API.
    const before = reads.length;
    await open('khong-phai-ma');
    await expect(page.getByRole('heading', { name: 'Không xem được chứng nhận này' })).toBeVisible();
    assert.equal(reads.length, before);

    // Vé chưa có kết quả và vé đã hủy: câu giải thích, không có tờ chứng nhận.
    await open(PENDING);
    await expect(page.getByRole('heading', { name: 'Chưa có chứng nhận' })).toBeVisible();
    await expect(page.locator('.certificate-message')).toContainText('Vé BIB 10K-0042 của giải Giải Chạy Đêm Phố Cổ Hội An chưa có thời gian về đích');
    await open(EVENT_CANCELLED);
    await expect(page.getByRole('heading', { name: 'Vé này không có chứng nhận' })).toBeVisible();
    await expect(page.locator('.certificate-sheet')).toHaveCount(0);
    await open(CANCELLED);
    await expect(page.getByRole('heading', { name: 'Vé này không có chứng nhận' })).toBeVisible();
    await expect(page.locator('.certificate-sheet')).toHaveCount(0);

    // Điện thoại 400px: không cuộn ngang.
    await page.setViewportSize({ width: 400, height: 860 });
    await open(LONG);
    await expect(sheet).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Trang chứng nhận cuộn ngang ở 400px');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-mobile.png', fullPage: true });

    if (errors.length) throw new Error('Lỗi trang: ' + errors.join(' | '));
    console.log('PASS: khách mời đăng nhập, link trên thẻ vé, chủ vé thấy đủ số liệu tiếng Việt và nút in, bản in một trang A4 ngang không header/footer kể cả tên dài, người khác và mã lạ bị chặn, mã sai định dạng không gọi API, vé chưa có kết quả và vé đã hủy có câu giải thích, 400px không cuộn ngang (API giả).');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
