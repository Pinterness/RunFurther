// P31 · Kiểm bộ lọc trang /events trên trình duyệt thật (next dev + API thật nối DB dev, chỉ đọc, không ghi gì).
// Chạy: bật API (npm run dev:api) và web (npm run dev:web), rồi `node scripts/checkEventFiltersUI.js`.
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const base = process.env.WEB_TEST_URL || 'http://localhost:3000';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    page.on('pageerror', error => errors.push(error.message));
    const search = () => new URL(page.url()).searchParams;
    const chip = name => page.locator('.event-filter-panel .event-distance-chip', { hasText: name });

    // Link cũ của trang chủ (?distance=21) chuyển về nhóm Half và nút 21K sáng.
    await page.goto(base + '/events?distance=21', { waitUntil: 'networkidle' });
    assert.equal(search().get('distance'), 'half', 'link cũ phải chuyển sang ?distance=half');
    await expect(chip('21K')).toHaveAttribute('aria-pressed', 'true');

    // Bấm nút cự ly là áp dụng ngay, không cần bấm Tìm; dải "Đang lọc" hiện đúng điều kiện.
    await chip('10K').click();
    await expect.poll(() => search().get('distance')).toBe('10k');
    await expect(chip('10K')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('link', { name: 'Bỏ lọc 10K' })).toBeVisible();

    // Chọn thành phố từ danh sách; số giải cập nhật trong vùng role=status.
    await chip('Tất cả').click();
    await expect.poll(() => search().get('distance')).toBe(null);
    const city = page.locator('#event-city');
    const firstCity = await city.locator('option').nth(1).getAttribute('value');
    await city.selectOption(firstCity);
    await expect.poll(() => search().get('city')).toBe(firstCity);
    await expect(page.getByRole('status')).toHaveText(/\d+ giải phù hợp/);

    // Từ khóa áp dụng sau khi ngừng gõ, focus vẫn ở ô từ khóa (form không bị dựng lại).
    const input = page.locator('#event-search');
    await input.fill('ha');
    await expect.poll(() => search().get('search'), { timeout: 3000 }).toBe('ha');
    await expect(input).toBeFocused();

    // Bỏ một điều kiện: focus chuyển sang nút kế bên trong dải, không rơi về đầu trang.
    await page.getByRole('link', { name: 'Bỏ lọc “ha”' }).click();
    await expect.poll(() => search().get('search')).toBe(null);
    await expect(page.getByRole('link', { name: 'Bỏ lọc ' + firstCity })).toBeFocused();
    await page.getByRole('link', { name: 'Xóa tất cả' }).click();
    await expect.poll(() => page.url()).toBe(base + '/events');

    // Bấm Lùi quay về bộ lọc trước (đổi nút là một mục lịch sử), không văng khỏi trang giải.
    await chip('5K').click();
    await expect.poll(() => search().get('distance')).toBe('5k');
    await chip('10K').click();
    await expect.poll(() => search().get('distance')).toBe('10k');
    await page.goBack();
    await expect.poll(() => search().get('distance')).toBe('5k');
    await expect(chip('5K')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('link', { name: 'Xóa tất cả' }).click();
    await expect.poll(() => page.url()).toBe(base + '/events');

    // 0 kết quả: bấm "Bỏ lọc …" thì danh sách quay lại và focus không rơi về đầu trang.
    await input.fill('zzkhongcogiainao');
    await expect(page.locator('.event-empty')).toBeVisible();
    await page.locator('.event-empty').getByRole('link', { name: /^Bỏ lọc/ }).click();
    await expect.poll(() => search().get('search')).toBe(null);
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', 'focus rơi về body sau khi bỏ lọc');

    // Không có từ khóa thì ô sắp xếp không có "Phù hợp nhất".
    assert.deepEqual(await page.locator('#event-sort option').allTextContents(), ['Ngày chạy gần nhất', 'Mới đăng gần đây']);

    // Điện thoại 390px: khối lọc thu vào nút "Bộ lọc", bảng trượt giữ focus, Esc đóng và trả focus về nút mở.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.event-filter-panel')).toBeHidden();
    const trigger = page.getByRole('button', { name: /^Bộ lọc/ });
    await trigger.click();
    const sheet = page.getByRole('dialog', { name: 'Bộ lọc' });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(trigger).toBeFocused();
    // Chạm nền tối (ngoài bảng) thì đóng; nút cự ly trong bảng có viền rõ.
    await trigger.click();
    assert.ok(await sheet.locator('.event-distance-chip').first().evaluate(node => parseFloat(getComputedStyle(node).borderTopWidth) >= 1), 'nút cự ly trong bảng trượt mất viền');
    await page.mouse.click(195, 8);
    await expect(sheet).toBeHidden();
    await trigger.click();
    await sheet.locator('.event-distance-chip', { hasText: '21K' }).click();
    assert.equal(search().get('distance'), null, 'trong bảng trượt chưa áp dụng ngay');
    const view = sheet.getByRole('button', { name: /^Xem \d+ giải$/ });
    await expect(view).toBeVisible();
    await view.click();
    await expect.poll(() => search().get('distance')).toBe('half');
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('button', { name: 'Bộ lọc (1)' })).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'trang cuộn ngang ở 390px');

    // Không có JavaScript: Form vẫn gửi GET; nút cự ly là nút gửi form nên bấm vẫn lọc được, ô lọc vẫn hiện trên điện thoại.
    const plain = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
    const noJs = await plain.newPage();
    await noJs.goto(base + '/events?distance=half', { waitUntil: 'load' });
    await expect(noJs.locator('.event-filter-panel')).toBeVisible();
    await noJs.locator('.event-filter-panel .event-distance-chip', { hasText: '10K' }).click();
    await noJs.waitForURL(url => url.searchParams.get('distance') === '10k');
    // Không có JavaScript vẫn bỏ được một điều kiện trong dải "Đang lọc".
    await noJs.getByRole('link', { name: 'Bỏ lọc 10K' }).click();
    await noJs.waitForURL(url => !url.searchParams.get('distance'));
    await plain.close();

    if (errors.length) throw new Error('Lỗi trang: ' + errors.join(' | '));
    console.log('PASS: link cũ ?distance=21 sáng nút 21K, nút cự ly áp dụng ngay, chọn thành phố từ danh sách, từ khóa áp dụng sau khi ngừng gõ và giữ focus, bỏ một điều kiện chuyển focus đúng chỗ, sắp xếp không có "Phù hợp nhất" khi chưa có từ khóa, điện thoại 390px mở/đóng bảng lọc bằng Esc trả focus, "Xem N giải" mới áp dụng, không cuộn ngang, không có JavaScript vẫn lọc và bỏ lọc được, Lùi trang về bộ lọc trước, 0 kết quả bỏ lọc giữ focus, chạm nền tối đóng bảng, nút trong bảng có viền.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
