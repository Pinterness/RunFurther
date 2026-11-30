// Chụp ảnh tĩnh của 5 trạm hành trình 3D trên trang chủ, dùng cho chế độ ít chuyển động và khi tắt JavaScript
// (TrailScene hiện ảnh này thay cho cảnh 3D). Ảnh khớp đúng cảnh người dùng thấy ở chế độ thường, nên không cần vẽ mới.
// Chạy khi đã có `npm run dev:web` (hoặc WEB_TEST_URL); ghi đè public/assets/landing/journey-0N.webp và journey-01-mobile.webp.
// Dùng lại khi cảnh 3D thay đổi: node scripts/captureJourneyStills.js
const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const sharp = require('sharp');

const base = process.env.WEB_TEST_URL || 'http://localhost:3000';
const out = path.join(__dirname, '..', 'public', 'assets', 'landing');
// Khung cảnh 3D cao bằng màn hình trừ header (88px máy tính, 76px điện thoại). Màn hình thấp hơn 650px thì cảnh 3D tự
// tắt (useJourneyController), nên bản điện thoại chụp cao hơn rồi cắt về 780x1040 (3:4). Chỉ trạm 01 (hero) cần bản
// điện thoại; trạm 02–05 là thẻ 16:9 nên dùng chung ảnh ngang.
const SIZES = [
  { suffix: '', viewport: { width: 1600, height: 900 + 88 }, scale: 1 },
  { suffix: '-mobile', viewport: { width: 390, height: 680 + 76 }, scale: 2, crop: { width: 780, height: 1040 }, chapters: 1 },
];
// Ẩn mọi thứ đè lên cảnh (chữ của trạm, nút, nút Hỗ trợ, biểu tượng dev của Next) trước khi chụp, chỉ chừa canvas.
// Tắt cả transition, vì CSS gốc chuyển visibility có độ trễ.
const HIDE = 'body *{visibility:hidden!important;transition:none!important}.immersive-canvas,.immersive-canvas *{visibility:visible!important}';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    for (const size of SIZES) {
      const page = await browser.newPage({ viewport: size.viewport, deviceScaleFactor: size.scale });
      await page.goto(base, { waitUntil: 'networkidle' });
      const scene = page.locator('.immersive-journey');
      await expect(scene).toHaveAttribute('data-enhanced', 'true', { timeout: 30000 });
      for (let index = 0; index < (size.chapters || 5); index++) {
        if (index > 0) await page.locator('.immersive-controls nav button').nth(index).click();
        await expect(scene).toHaveAttribute('data-chapter', String(index), { timeout: 30000 });
        await expect(scene).toHaveAttribute('data-activity', 'idle', { timeout: 30000 });
        await page.waitForTimeout(800); // camera ổn định sau khi dừng
        const style = await page.addStyleTag({ content: HIDE });
        const shot = await page.locator('.immersive-canvas').screenshot();
        await style.evaluate(node => node.remove());
        const file = path.join(out, `journey-0${index + 1}${size.suffix}.webp`);
        const image = size.crop ? sharp(shot).resize(size.crop.width, size.crop.height, { fit: 'cover', position: 'attention' }) : sharp(shot);
        const info = await image.webp({ quality: 80 }).toFile(file);
        console.log(path.basename(file), `${info.width}x${info.height}`, `${Math.round(info.size / 1024)} KB`);
      }
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
