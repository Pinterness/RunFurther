// P28: form tạo/sửa → trang giải render phía server → giá đặt vé qua API thật trên MongoDB trong bộ nhớ.
// Giữ thêm các ca API giả của task 3 để kiểm gói miễn phí, gói tắt và bản chụp đơn cũ.
// Claude chạy khi web đã mở ở 3000 và cổng 5000 còn trống. Codex chỉ kiểm cú pháp theo Q07.
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WEB_URL = process.env.WEB_URL ?? 'http://localhost:3000';
const OUTPUT = path.join('.codex-scratch', 'p28');
const DAY = 86400000;
const BOOKING_ID = '64b000000000000000000028';
const user = { id: '64b000000000000000000001', fullName: 'Người chạy P28', email: 'p28@ui.local', phone: '0900000000', systemRole: 'RUNNER' };
const profile = { birthday: '1995-04-12', gender: 'Nam', nationality: 'Việt Nam', shirtSize: 'M', club: '', emergencyContact: '', emergencyPhone: '' };
const category = { _id: '64b000000000000000000021', code: '21K', name: 'Bán marathon', distance: 21, price: 100000, quotaTotal: 100, quotaSold: 0, quotaHold: 0, rules: { minAge: 18 } };
const photo = { code: 'photoPackage', name: 'Gói ảnh theo giải', price: 230000, enabled: true };
const free = { code: 'engraving', name: 'Khắc tên huy chương miễn phí cho người hoàn thành cự ly đã đăng ký', price: 0, enabled: true };
const defaults = [
  { code: 'photoPackage', name: 'Gói ảnh cá nhân đường chạy', price: 150000, enabled: true },
  { code: 'pastaParty', name: 'Vé tiệc Pasta Party', price: 100000, enabled: true },
];
const currency = amount => Number(amount).toLocaleString('vi-VN') + 'đ';

function eventFixture(extra = {}) {
  return { _id: '64b000000000000000000020', slug: 'noi-dung-p28', name: 'Giải nội dung P28', status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY).toISOString(), registrationEnd: new Date(Date.now() + DAY).toISOString(), raceDate: new Date(Date.now() + 30 * DAY).toISOString() },
    location: { city: 'Huế', venue: 'Bờ sông Hương' }, ...extra };
}

async function fixturePage(browser, initialEvent) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(user => {
    localStorage.setItem('rf_token', 'p28-ui-fixture');
    localStorage.setItem('rf_user', JSON.stringify(user));
  }, user);
  const page = await context.newPage();
  const state = { event: initialEvent, holdBody: null, booking: null, errors: [] };
  page.on('pageerror', error => state.errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const apiPath = url.pathname.slice(url.pathname.indexOf('/api') + 4);
    const reply = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return reply({});
    if (apiPath === '/auth/me') return reply({ user, profile });
    if (apiPath === '/admin/organizer-access') return reply({ application: null });
    if (apiPath === '/notifications') return reply({ notifications: [] });
    if (apiPath === '/chat/unread') return reply({ count: 0 });
    // Thanh đầu trang (PR #46) đọc trạng thái chat: người dùng thử chưa bật chat, chưa có hội thoại.
    if (apiPath === '/chat/me') return reply({ consent: false, marketplaceConsent: false });
    if (apiPath === '/chat/conversations') return reply({ conversations: [], hasMore: false });
    if (apiPath === '/wallet') return reply({ wallet: { balance: 1000000 }, runPoints: { balance: 0 } });
    if (apiPath === '/wallet/payments') return reply({ payments: [] });
    if (apiPath === '/events/' + state.event.slug) return reply({ event: state.event });
    if (apiPath === '/events/' + state.event.slug + '/categories') return reply({ event: state.event, categories: [category] });
    if (apiPath === '/bookings/hold' && request.method() === 'POST') {
      state.holdBody = request.postDataJSON();
      if (state.rejectAddon) return reply({ code: 'ADDON_UNAVAILABLE', message: 'Dịch vụ đã ngừng bán hoặc không thuộc giải này.' }, 409);
      assert.deepEqual(state.holdBody.addons, [photo.code, free.code], 'trình duyệt chỉ gửi mã dịch vụ đã chọn');
      state.booking = { _id: BOOKING_ID, orderCode: 'RUNP28UI', status: 'HOLD', eventId: { slug: state.event.slug }, categoryId: category,
        addonSnapshot: [photo, free].map(({ code, name, price }) => ({ code, name, price })),
        price: 100000, totalAmount: 330000, finalAmount: 330000, expiresAt: new Date(Date.now() + 600000).toISOString() };
      return reply({ booking: state.booking, holdSecondsRemaining: 600, bankInfo: null, vietQrUrl: null, transferBlocked: true }, 201);
    }
    if (apiPath === '/bookings/' + BOOKING_ID) return reply({ booking: state.booking, holdSecondsRemaining: 590, bankInfo: null, vietQrUrl: null, transferBlocked: true });
    throw new Error('Chưa có dữ liệu giả cho ' + request.method() + ' ' + apiPath);
  });
  return { context, page, state };
}

// Đo màu thực của chữ vừa sửa và nền phía sau nó, tính WCAG AA cho từng cỡ chữ.
async function checkContrast(page, selector) {
  const measurements = await page.locator(selector).evaluateAll(nodes => {
    const rgb = color => color.match(/[\d.]+/g).map(Number);
    const luminance = color => rgb(color).slice(0, 3).map(value => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    return nodes.map(node => {
      const style = getComputedStyle(node);
      let parent = node, background = 'rgb(255, 255, 255)';
      while (parent) {
        const candidate = getComputedStyle(parent).backgroundColor;
        const channels = rgb(candidate);
        if (channels.length < 4 || channels[3] === 1) { background = candidate; break; }
        parent = parent.parentElement;
      }
      const foregroundLight = luminance(style.color), backgroundLight = luminance(background);
      const ratio = (Math.max(foregroundLight, backgroundLight) + 0.05) / (Math.min(foregroundLight, backgroundLight) + 0.05);
      const size = Number.parseFloat(style.fontSize), weight = Number.parseInt(style.fontWeight, 10);
      return { text: node.textContent.trim(), color: style.color, background, ratio, minimum: size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5 };
    });
  });
  assert.ok(measurements.length > 0, 'phải đo được chữ trên phần dịch vụ');
  for (const item of measurements) assert.ok(item.ratio >= item.minimum, `Tương phản ${item.text}: ${item.ratio.toFixed(2)}:1 < ${item.minimum}:1`);
  console.log('Tương phản WCAG AA:', JSON.stringify(measurements));
}

async function checkViewports(page, label, selector) {
  for (const width of [1440, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.equal(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.rf-dialog[open], .event-content-editor, .event-content-section')].some(node => node.scrollWidth > node.clientWidth + 1)), false, label + ' tràn ngang ở ' + width + 'px');
    await checkContrast(page, selector);
    if ([1440, 390].includes(width)) await page.screenshot({ path: path.join(OUTPUT, `${label}-${width}.png`), fullPage: true, animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

async function checkEditorError(page, field, message) {
  const input = page.locator(`[data-content-field="${field}"]`);
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toBeFocused();
  const id = 'error-' + field.replaceAll('.', '-');
  await expect(page.locator('#' + id)).toHaveText(message);
  assert.ok((await input.getAttribute('aria-describedby')).split(' ').includes(id));
}

async function checkRowFocus(page) {
  for (const [key, first, remove, add] of [
    ['schedule', 'schedule-time-', 'Xóa mốc ', 'Thêm mốc lịch trình'],
    ['benefits', 'benefit-', 'Xóa quyền lợi ', 'Thêm quyền lợi'],
    ['addons', 'addon-code-', 'Xóa dịch vụ ', 'Thêm dịch vụ'],
  ]) {
    const inputs = page.locator(`[name^="${first}"]`);
    const original = key === 'addons' ? await page.locator('.event-addon-editor').evaluateAll(rows => rows.map(row => Object.fromEntries([...row.querySelectorAll('input')].map(input => [input.name.split('-')[1], input.type === 'checkbox' ? input.checked : input.value])))) : [];
    if (!await inputs.count()) await page.getByRole('button', { name: add, exact: true }).focus();
    while (await inputs.count()) await page.getByRole('button', { name: remove + '1', exact: true }).click();
    await expect(page.getByRole('button', { name: add, exact: true })).toBeFocused();
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: add, exact: true }).click();
    const last = await inputs.nth(2).elementHandle();
    await page.getByRole('button', { name: remove + '2', exact: true }).click();
    await expect(inputs.nth(1)).toBeFocused();
    assert.equal(await last.evaluate(node => node === document.activeElement), true, 'Dòng kế tiếp phải giữ nguyên DOM và focus');
    await page.getByRole('button', { name: remove + '2', exact: true }).click();
    await expect(inputs.first()).toBeFocused();
    await page.getByRole('button', { name: remove + '1', exact: true }).click();
    await expect(page.getByRole('button', { name: add, exact: true })).toBeFocused();
    for (const [index, row] of original.entries()) {
      await page.getByRole('button', { name: add, exact: true }).click();
      for (const part of ['code', 'name', 'price']) await page.locator(`[name="addon-${part}-${index}"]`).fill(row[part]);
      await page.locator(`[name="addon-enabled-${index}"]`).setChecked(row.enabled);
    }
  }
}

async function checkCoverFits(page) {
  await page.setViewportSize({ width: 360, height: 1000 });
  const title = page.locator('.event-cover-content h1');
  const original = await title.textContent();
  try {
    await title.evaluate(node => { node.textContent = 'Giải chạy ven sông Hương – cùng nhau chinh phục đường chạy'; });
    assert.equal(await page.locator('.event-cover').evaluate(cover => {
      const bounds = cover.getBoundingClientRect();
      return [...cover.querySelectorAll('h1, .event-cover-meta, .event-cover-meta span')].every(node => {
        const rect = node.getBoundingClientRect();
        return rect.top >= bounds.top && rect.bottom <= bounds.bottom + 1 && rect.left >= bounds.left && rect.right <= bounds.right + 1;
      });
    }), true, '360px: tên giải và toàn bộ dải ngày giờ phải nằm trong ảnh bìa');
    await page.screenshot({ path: path.join(OUTPUT, 'bia-ten-dai-360.png'), fullPage: true, animations: 'disabled' });
  } finally { await title.evaluate((node, value) => { node.textContent = value; }, original); }
  await page.setViewportSize({ width: 1440, height: 1000 });
}

// Dùng cùng các bước cho cả hộp tạo giải và trang sửa, tránh hai form lệch payload.
async function fillEditorContent(page, label = 'form-noi-dung') {
  await page.getByLabel('Mô tả giải', { exact: true }).fill('Chạy dọc sông Hương.\nCùng nhau về đích.');
  await page.getByRole('button', { name: 'Thêm mốc lịch trình', exact: true }).click();
  await page.getByLabel('Giờ mốc 1', { exact: true }).fill('05:30');
  await page.getByLabel('Nội dung mốc 1', { exact: true }).fill('Xuất phát cự ly 21 km');
  await page.getByRole('button', { name: 'Thêm mốc lịch trình', exact: true }).click();
  await page.getByRole('button', { name: 'Xóa mốc 2', exact: true }).click();
  await page.getByLabel('Địa chỉ nhận kit', { exact: true }).fill('Nhà thi đấu Huế');
  await page.getByLabel('Nhận kit từ', { exact: true }).fill('2030-03-01T08:00');
  await page.getByLabel('Nhận kit đến', { exact: true }).fill('2030-03-01T17:00');
  await page.getByLabel('Ghi chú nhận kit', { exact: true }).fill('Mang giấy tờ.\nNhận trước ngày đua.');
  await page.getByRole('button', { name: 'Thêm quyền lợi', exact: true }).click();
  await page.getByLabel('Quyền lợi 1', { exact: true }).fill('Huy chương hoàn thành');
  await page.getByLabel('Giá dịch vụ 1 (đ)', { exact: true }).fill('230000');
  await page.getByRole('switch', { name: 'Bật dịch vụ 2', exact: true }).uncheck();
  await checkViewports(page, label, '.event-content-editor h3, .event-content-editor label, .event-content-editor .event-content-hint, .event-content-editor button');
}

async function checkPublicContent(page, event) {
  await page.goto(WEB_URL + '/events/' + event.slug, { waitUntil: 'networkidle' });
  await expect(page.locator('#introduction')).toContainText('Chạy dọc sông Hương.\nCùng nhau về đích.');
  await expect(page.locator('#introduction .event-content-lines')).toHaveCSS('white-space', 'pre-wrap');
  await expect(page.locator('#race-schedule')).toContainText('05:30');
  await expect(page.locator('#race-schedule')).toContainText('Xuất phát cự ly 21 km');
  await expect(page.locator('.event-start-clock')).toContainText('05:30');
  await expect(page.locator('#kit-pickup')).toContainText('Nhà thi đấu Huế');
  await expect(page.locator('#kit-pickup')).toContainText('08:00');
  const link = page.getByRole('link', { name: 'Mở bản đồ địa chỉ nhận kit ↗', exact: true });
  assert.equal(new URL(await link.getAttribute('href')).searchParams.get('query'), 'Nhà thi đấu Huế');
  await expect(page.locator('#benefits')).toContainText('Huy chương hoàn thành');
  await expect(page.locator('.event-copy iframe')).toHaveCount(0);
  await checkViewports(page, 'trang-giai', '.event-content-section h2, .event-content-section p, .event-content-kicker, .event-day-schedule time, .event-day-schedule li > span, .event-content-map, #benefits li, .event-start-clock');
  await checkCoverFits(page);
}

async function scenario(browser) {
  const legacy = await fixturePage(browser, eventFixture());
  try {
    await legacy.page.goto(WEB_URL + '/events/noi-dung-p28/register', { waitUntil: 'networkidle' });
    const group = legacy.page.getByRole('group', { name: 'Dịch vụ bổ sung' });
    await expect(group.getByRole('checkbox')).toHaveCount(2);
    for (const item of defaults) {
      await expect(group.getByRole('checkbox', { name: new RegExp(item.name) })).toBeVisible();
      await expect(group).toContainText('+' + currency(item.price));
    }
    await checkViewports(legacy.page, 'goi-mac-dinh', '.checkout-addons legend, .checkout-addon-name > span, .checkout-addon > span:last-child');
    assert.deepEqual(legacy.state.errors, []);
  } finally { await legacy.context.close(); }

  const empty = await fixturePage(browser, eventFixture({ addons: [] }));
  try {
    await empty.page.goto(WEB_URL + '/events/noi-dung-p28/register', { waitUntil: 'networkidle' });
    await expect(empty.page.locator('form.checkout-layout')).toBeVisible();
    await expect(empty.page.getByRole('group', { name: 'Dịch vụ bổ sung' })).toHaveCount(0);
    assert.deepEqual(empty.state.errors, []);
  } finally { await empty.context.close(); }

  const current = await fixturePage(browser, eventFixture({ addons: [photo, free, { code: 'pastaParty', name: 'Tiệc đã ngừng bán', price: 100000, enabled: false }] }));
  try {
    const { page, state } = current;
    await page.goto(WEB_URL + '/events/noi-dung-p28/register', { waitUntil: 'networkidle' });
    const group = page.getByRole('group', { name: 'Dịch vụ bổ sung' });
    await expect(group.getByRole('checkbox')).toHaveCount(2);
    await expect(group).not.toContainText('Tiệc đã ngừng bán');
    const photoChoice = group.getByRole('checkbox', { name: new RegExp(photo.name) });
    await photoChoice.focus();
    await photoChoice.press('Space');
    await expect(photoChoice).toBeChecked();
    await group.getByRole('checkbox', { name: new RegExp(free.name) }).check();
    await expect(page.locator('form.checkout-layout aside')).toContainText('330.000đ');
    await checkViewports(page, 'goi-theo-giai', '.checkout-addons legend, .checkout-addon-name > span, .checkout-addon > span:last-child');
    const entered = await page.locator('#checkout-name').inputValue();
    await page.locator('#checkout-phone').fill('0901234567');
    state.rejectAddon = true;
    await page.getByRole('button', { name: 'Giữ chỗ & thanh toán', exact: true }).click();
    await expect(group.getByRole('alert')).toHaveText('Một dịch vụ không còn được bán. Bỏ chọn dịch vụ đó để tiếp tục.');
    await expect(group).toBeFocused();
    await expect(page.locator('#checkout-name')).toHaveValue(entered);
    await expect(page.locator('#checkout-phone')).toHaveValue('0901234567');
    await expect(photoChoice).toBeChecked();
    state.rejectAddon = false;
    await page.getByRole('button', { name: 'Giữ chỗ & thanh toán', exact: true }).click();
    const purchased = page.getByRole('region', { name: 'Dịch vụ đã chọn' });
    await expect(purchased).toContainText(photo.name);
    await expect(purchased).toContainText('230.000đ');
    await expect(purchased).toContainText(free.name);
    await expect(purchased).toContainText('0đ');
    assert.ok(state.holdBody, 'đã gửi yêu cầu giữ chỗ');
    // Chủ giải đã bỏ mọi gói: mở lại đơn vẫn phải đọc bản chụp của đơn, không lấy cấu hình mới.
    state.event = { ...state.event, addons: [] };
    await page.goto(WEB_URL + '/events/noi-dung-p28/register?booking=' + BOOKING_ID, { waitUntil: 'networkidle' });
    await expect(purchased).toContainText(photo.name);
    await expect(purchased).toContainText('230.000đ');
    await checkViewports(page, 'ban-chup-don-cu', '.checkout-addon-summary h2, .checkout-addon-summary dt, .checkout-addon-summary dd');
    assert.deepEqual(state.errors, [], 'không có lỗi JavaScript trong trang đặt vé');
  } finally { await current.context.close(); }
}

async function startBackend() {
  process.env.JWT_SECRET ||= 'p28-ui-in-memory-secret';
  const { app } = require('../src/backend/server');
  const { createBackendHarness } = require('../tests/helpers/backendHarness');
  const harness = createBackendHarness({ app, dbName: 'runfurther_ui_event_content' });
  try {
    await harness.start();
    // Trang giải fetch ở server Next nên cần đúng cổng API 5000, route giả trong trình duyệt không bao phủ được.
    const server = app.listen(5000, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', error => reject(error.code === 'EADDRINUSE' ? new Error('Cổng 5000 đang bận; tắt dev:api trước khi kiểm P28.') : error));
    });
    harness.addCleanup(() => new Promise(resolve => server.close(resolve)));
    return harness;
  } catch (error) { await harness.stop(); throw error; }
}

async function authenticatedPage(browser, account) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Ho_Chi_Minh' });
  await context.addInitScript(account => {
    localStorage.setItem('rf_token', account.token);
    localStorage.setItem('rf_user', JSON.stringify({ ...account, systemRole: 'RUNNER' }));
  }, account);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return { context, page, errors };
}

async function realScenario(browser, backend) {
  const owner = await backend.createUser({ fullName: 'Chủ giải P28' });
  const runner = await backend.createUser({ fullName: 'Người chạy P28', balance: 1000000, dob: '1995-04-12' });
  const Organization = require('../src/backend/models/Organization');
  const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
  const org = await Organization.create({ name: 'BTC nội dung P28', slug: 'btc-noi-dung-p28', ownerId: owner.id });
  await OrganizerApplication.create({ userId: owner.id, organizationName: org.name, phone: '0900000000', description: 'Tổ chức giải thử nội dung', status: 'APPROVED' });
  const organizer = await authenticatedPage(browser, owner);
  const buyer = await authenticatedPage(browser, runner);
  const guest = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  try {
    const page = organizer.page;
    await page.goto(WEB_URL + '/organizer', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Tạo sự kiện', exact: true }).click();
    for (const [label, value] of [['Tên giải chạy', 'Giải nội dung P28'], ['Đường dẫn (slug)', 'noi-dung-p28-that'], ['Tỉnh / thành phố', 'Huế'], ['Địa điểm xuất phát', 'Bờ sông Hương'], ['Bắt đầu đăng ký', '2020-01-01T09:00'], ['Kết thúc đăng ký', '2030-03-01T23:59'], ['Ngày giờ thi đấu', '2030-03-03T05:30']]) await page.getByLabel(label, { exact: true }).fill(value);
    await checkRowFocus(page);
    await fillEditorContent(page, 'form-tao-giai');
    const description = page.getByRole('dialog').getByLabel('Mô tả giải', { exact: true });
    const validDescription = await description.inputValue();
    await description.fill('<b>Nội dung sai</b>');
    await page.getByRole('button', { name: 'Tạo sự kiện bản nháp', exact: true }).click();
    await checkEditorError(page, 'description', 'Mô tả phải là chữ thuần, tối đa 5.000 ký tự, không chứa HTML.');
    assert.ok((await description.getAttribute('aria-describedby')).includes('description-limit'));
    await description.fill(validDescription);
    const creating = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/events' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Tạo sự kiện bản nháp', exact: true }).click();
    const created = await creating;
    assert.equal(created.status(), 201, await created.text());
    const { event } = await created.json();
    await page.waitForURL(WEB_URL + '/organizer/events/' + event._id);
    await expect(page.getByLabel('Mô tả giải', { exact: true })).toHaveValue('Chạy dọc sông Hương.\nCùng nhau về đích.');
    await expect(page.getByLabel('Giá dịch vụ 1 (đ)', { exact: true })).toHaveValue('230000');
    await expect(page.getByRole('switch', { name: 'Bật dịch vụ 2', exact: true })).not.toBeChecked();
    await page.getByLabel('Mô tả giải', { exact: true }).fill('Chạy dọc sông Hương.\nCùng nhau về đích.\nĐã cập nhật qua form sửa.');
    const endpoint = '**/api/admin/events/' + event._id;
    const rejectField = route => route.request().method() === 'PATCH'
      ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ field: 'schedule.0.label', message: 'Nhãn lịch trình không hợp lệ.' }) })
      : route.continue();
    await page.route(endpoint, rejectField);
    await page.getByRole('button', { name: 'Lưu thông tin sự kiện', exact: true }).click();
    await checkEditorError(page, 'schedule.0.label', 'Nhãn lịch trình không hợp lệ.');
    await page.unroute(endpoint, rejectField);
    await checkViewports(page, 'form-sua-giai', '.event-content-editor h3, .event-content-editor label, .event-content-editor .event-content-hint, .event-content-editor button');
    const saving = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/events/' + event._id && response.request().method() === 'PATCH');
    await page.getByRole('button', { name: 'Lưu thông tin sự kiện', exact: true }).click();
    const saved = await saving;
    assert.equal(saved.status(), 200, await saved.text());
    await expect(page.getByRole('status').filter({ hasText: 'Đã lưu thông tin sự kiện.' }).first()).toBeVisible();
    const categoryResult = await backend.request('/admin/events/' + event._id + '/categories', { method: 'POST', as: owner, body: { code: '21K', name: 'Bán marathon', distance: 21, price: 100000, quotaTotal: 100 } });
    assert.equal(categoryResult.status, 201, JSON.stringify(categoryResult.body));
    const opened = await backend.request('/admin/events/' + event._id, { method: 'PATCH', as: owner, body: { status: 'REGISTRATION_OPEN' } });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));

    const publicPage = await guest.newPage();
    const publicErrors = [];
    publicPage.on('pageerror', error => publicErrors.push(error.message));
    await checkPublicContent(publicPage, event);
    await expect(publicPage.locator('#introduction')).toContainText('Đã cập nhật qua form sửa.');

    const checkout = buyer.page;
    await checkout.goto(WEB_URL + '/events/' + event.slug + '/register', { waitUntil: 'networkidle' });
    await expect(checkout.locator('#checkout-name')).toHaveValue(runner.fullName);
    await checkout.locator('#checkout-phone').fill('0900000000');
    const group = checkout.getByRole('group', { name: 'Dịch vụ bổ sung' });
    await expect(group.getByRole('checkbox')).toHaveCount(1);
    await expect(group).not.toContainText('Vé tiệc Pasta Party');
    await group.getByRole('checkbox').check();
    await expect(checkout.locator('form.checkout-layout aside')).toContainText('330.000đ');
    const holding = checkout.waitForResponse(response => new URL(response.url()).pathname === '/api/bookings/hold' && response.request().method() === 'POST');
    await checkout.getByRole('button', { name: 'Giữ chỗ & thanh toán', exact: true }).click();
    const held = await holding;
    assert.equal(held.status(), 201, await held.text());
    const { booking } = await held.json();
    assert.equal(booking.totalAmount, 330000, 'Giá trả về từ API thật phải gồm vé 100.000đ và ảnh 230.000đ');
    assert.deepEqual(booking.addonSnapshot.map(item => item.price), [230000]);
    await expect(checkout.getByRole('region', { name: 'Dịch vụ đã chọn' })).toContainText('230.000đ');
    await checkViewports(checkout, 'dat-ve-api-that', '.checkout-addon-summary h2, .checkout-addon-summary dt, .checkout-addon-summary dd');

    // Giải cũ thật sự thiếu các trường: trang công khai vẫn có đăng ký, không có mục hay liên kết trống.
    const legacy = await backend.request('/admin/events', { method: 'POST', as: owner, body: { name: 'Giải cũ P28', slug: 'giai-cu-p28', organizerId: String(org._id), location: { city: 'Huế', venue: 'Bờ sông Hương' }, dateInfo: opened.body.event.dateInfo } });
    assert.equal(legacy.status, 201, JSON.stringify(legacy.body));
    // Luật sẵn có: giải phải có ít nhất một cự ly mới mở đăng ký được.
    const legacyCategory = await backend.request('/admin/events/' + legacy.body.event._id + '/categories', { method: 'POST', as: owner, body: { code: '10K', name: '10 km', distance: 10, price: 100000, quotaTotal: 100 } });
    assert.equal(legacyCategory.status, 201, JSON.stringify(legacyCategory.body));
    const legacyOpened = await backend.request('/admin/events/' + legacy.body.event._id, { method: 'PATCH', as: owner, body: { status: 'REGISTRATION_OPEN' } });
    assert.equal(legacyOpened.status, 200, JSON.stringify(legacyOpened.body));
    await publicPage.goto(WEB_URL + '/events/giai-cu-p28', { waitUntil: 'networkidle' });
    await expect(publicPage.locator('#introduction, #race-schedule, #kit-pickup, #benefits')).toHaveCount(0);
    await expect(publicPage.locator('a[href="#race-schedule"]')).toHaveCount(0);
    await expect(publicPage.locator('.order-card').getByRole('link', { name: 'Đăng ký – giữ chỗ 10 phút' })).toBeVisible();
    assert.deepEqual([...organizer.errors, ...buyer.errors, ...publicErrors], []);
  } finally { await guest.close(); await buyer.context.close(); await organizer.context.close(); }
}

async function main() {
  fs.mkdirSync(OUTPUT, { recursive: true });
  let backend, browser;
  try {
    backend = await startBackend();
    browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
    await realScenario(browser, backend);
    await scenario(browser);
    console.log('Đạt P28: tạo/sửa nội dung qua form, trang giải và giờ Việt Nam, mục trống ẩn, giá giữ chỗ từ API thật; thêm gói mặc định, gói tắt, gói 0đ, bản chụp đơn, bàn phím, AA và 4 khổ. Ảnh tại ' + OUTPUT);
  } finally { try { if (browser) await browser.close(); } finally { if (backend) await backend.stop(); } }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { checkContrast, checkViewports };
