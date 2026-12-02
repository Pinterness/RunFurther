// Kiểm trang /lookup (P22 task 1): hiện nhiều vé, vẫn đọc được dạng phản hồi cũ { ticket }, báo lỗi 404.
// Chạy sau npm run dev:web: node scripts/checkTicketLookupUI.js (API giả, không cần backend).
const { chromium, expect } = require('@playwright/test');
const base = process.env.WEB_TEST_URL || 'http://localhost:3000';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    let mode = 'many';
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path !== '/api/registrations/lookup') return route.fulfill({ status: 404, json: { message: 'x' } });
      if (mode === 'many') return route.fulfill({ json: { tickets: [
        { fullName: 'N. V. An', eventName: 'Giải Sông Hàn', category: '10 km', distance: 10, bibNumber: 'B1', status: 'CONFIRMED', raceKitIssued: false },
        { fullName: 'N. V. An', eventName: 'Giải Sơn Trà', category: '21 km', distance: 21, bibNumber: 'B2', status: 'KIT_COLLECTED', raceKitIssued: true },
      ] } });
      if (mode === 'old') return route.fulfill({ json: { ticket: { fullName: 'Nguyễn Văn An', eventName: 'Giải Cũ', category: '5 km', bibNumber: 'C1', status: 'CHECKED_IN', logistics: { raceKitIssued: true } } } });
      return route.fulfill({ status: 404, json: { message: 'Không tìm thấy thông tin đăng ký phù hợp.' } });
    });
    await page.goto(base + '/lookup', { waitUntil: 'networkidle' });
    const search = async () => { await page.locator('#query').fill('0901234567'); await page.getByRole('button', { name: 'Tra cứu' }).click(); };

    await search();
    await expect(page.locator('.lookup-result')).toHaveCount(2);
    await expect(page.locator('.lookup-count')).toHaveText('Tìm thấy 2 vé.');
    await expect(page.locator('.lookup-result').nth(1)).toContainText('Đã nhận race-kit');
    await expect(page.locator('.lookup-result').nth(1)).toContainText('Race-kit: Đã nhận');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });

    mode = 'old'; await search();
    await expect(page.locator('.lookup-result')).toHaveCount(1);
    await expect(page.locator('.lookup-count')).toHaveCount(0);
    await expect(page.locator('.lookup-result')).toContainText('Đã check-in');
    await expect(page.locator('.lookup-result')).toContainText('Race-kit: Đã nhận');

    mode = '404'; await search();
    await expect(page.locator('.notice-error')).toHaveText('Không tìm thấy thông tin đăng ký phù hợp.');
    await expect(page.locator('.lookup-result')).toHaveCount(0);

    if (errors.length) throw new Error('Lỗi trang: ' + errors.join(' | '));
    console.log('PASS: nhiều vé kèm số vé, nhãn trạng thái tiếng Việt, race-kit, dạng phản hồi cũ, lỗi 404 (API giả).');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
