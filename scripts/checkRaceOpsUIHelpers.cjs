// Luồng B dùng API giả đúng hợp đồng để không phụ thuộc nhánh backend đang làm song song.
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const WEB = process.env.WEB_TEST_URL || 'http://localhost:3000';
const ids = { event: 'e'.repeat(24), account: 'a'.repeat(24), station: 'b'.repeat(24), report: 'd'.repeat(24), broadcast: 'f'.repeat(24), category: 'c'.repeat(24) };
function contrast(a, b) {
  const lum = hex => { const rgb = hex.match(/[a-f\d]{2}/ig).map(n => parseInt(n, 16) / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4); return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722; };
  const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
// Ma trận mức 1,0 của Machado, Oliveira & Fernandes (2009), áp dụng trên RGB tuyến tính.
// Nguồn: https://colour.readthedocs.io/en/master/_modules/colour/blindness/machado2009.html
const MACHADO = {
  protanopia: [[.152286, 1.052583, -.204868], [.114503, .786281, .099216], [-.003882, -.048116, 1.051998]],
  deuteranopia: [[.367322, .860646, -.227968], [.280085, .672501, .047413], [-.011820, .042940, .968881]],
  tritanopia: [[1.255528, -.076749, -.178779], [-.078411, .930809, .147602], [.004733, .691367, .303900]],
};
function simulateMachado(hex, kind) {
  assert.ok(MACHADO[kind], 'Dạng mô phỏng Machado không hợp lệ');
  assert.match(hex, /^#[a-f\d]{6}$/i, 'Màu phải là mã hex sáu chữ số');
  const rgb = hex.slice(1).match(/../g).map(n => parseInt(n, 16) / 255)
    .map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
  return '#' + MACHADO[kind].map(row => {
    const linear = Math.max(0, Math.min(1, row.reduce((sum, value, i) => sum + value * rgb[i], 0)));
    const srgb = linear <= .0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - .055;
    return Math.round(srgb * 255).toString(16).padStart(2, '0');
  }).join('').toUpperCase();
}
function stationPalettes() {
  const css = fs.readFileSync(path.join(__dirname, '../src/components/staff/StationShell.module.css'), 'utf8');
  const roles = [...Object.keys(require('../src/lib/stationKinds.cjs').STATION_KINDS), 'EVENT_ADMIN'];
  return [false, true].flatMap(night => roles.map(role => {
    const tokens = {};
    // Chỉ đọc các quy tắc token của chính shell, theo thứ tự cascade; không sao chép màu tối sang script.
    for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const rule = selector.trim();
      if (!/^\.shell(?:\[data-(?:night|station)=[\w]+\])*$/.test(rule)) continue;
      const station = rule.match(/\[data-station=(\w+)\]/)?.[1], mode = rule.match(/\[data-night=(\w+)\]/)?.[1];
      if ((station && station !== role) || (mode && mode !== String(night))) continue;
      for (const [, name, value] of body.matchAll(/--([\w]+):\s*(#[a-f\d]{3,6})\b/ig)) {
        tokens[name] = (value.length === 4 ? '#' + [...value.slice(1)].map(n => n + n).join('') : value).toUpperCase();
      }
    }
    return { role, night, button: tokens.accent, foreground: tokens.accentText, background: tokens.bg, text: tokens.fg, muted: tokens.muted };
  }));
}
function auditStationColors(palettes = stationPalettes()) {
  const report = { contrast: [], simulations: [], pairs: [] };
  assert.equal(palettes.length, 14, 'Cần đủ bảy bản sắc ở hai chế độ');
  for (const palette of palettes) {
    const { role, night, button, foreground, background, text, muted } = palette;
    const row = { role, night, button: contrast(foreground, button), body: contrast(text, background), muted: contrast(muted, background) };
    assert.ok(row.button >= 7 && row.body >= 4.5 && row.muted >= 4.5, `Tương phản ${role} · ${night ? 'tối' : 'sáng'}: ${JSON.stringify(row)}`);
    report.contrast.push(row);
    for (const kind of Object.keys(MACHADO)) report.simulations.push({ role, night, kind, original: button, simulated: simulateMachado(button, kind) });
  }
  for (const night of [false, true]) for (const kind of Object.keys(MACHADO)) {
    for (const roles of [['MEDICAL', 'CHECKPOINT'], ['WATER_STATION', 'VOLUNTEER']]) {
      const [first, second] = roles.map(role => report.simulations.find(row => row.role === role && row.night === night && row.kind === kind).simulated);
      assert.notEqual(first, second, `${roles.join('–')} trùng màu sau Machado ${kind} · ${night ? 'tối' : 'sáng'}`);
      const rgb = hex => hex.slice(1).match(/../g).map(n => parseInt(n, 16));
      const a = rgb(first), b = rgb(second), distance = Math.hypot(...a.map((n, i) => n - b[i]));
      report.pairs.push({ roles, night, kind, first, second, distance });
    }
  }
  return report;
}
function checkContrast() {
  const { STATION_KINDS } = require('../src/lib/stationKinds.cjs');
  for (const [name, fg, bg, min] of [
    ...Object.entries(STATION_KINDS).map(([name, t]) => [name + ' · nút', t.foreground, t.button, 7]),
    ...Object.entries(STATION_KINDS).map(([name, t]) => [name + ' · chữ', t.text, t.background, 4.5]),
    ...['#5FA8E8', '#FF7B7B', '#FFD000', '#4FC3B0', '#FF7A1A', '#A894F0', '#7FC48A'].flatMap(color => [['Nhấn tối ' + color, color, '#121212', 4.5], ['Nút tối ' + color, '#111111', color, 7]]),
    ['Điều hành sáng · nút', '#FFFFFF', '#263426', 7], ['Nội dung sáng', '#20241E', '#FFFEFA', 4.5], ['Phụ sáng', '#4C554C', '#FFFEFA', 4.5], ['Nội dung tối', '#F5F6F2', '#121212', 4.5], ['Phụ tối', '#C1C8BD', '#121212', 4.5],
  ]) {
    const ratio = contrast(fg, bg); assert.ok(ratio >= min, `${name}: ${ratio.toFixed(2)} chưa đạt ${min}`); console.log(`${name}: ${ratio.toFixed(2)}:1`);
  }
}
async function fixture(page, initialRole = 'TIMING') {
  const state = { role: initialRole, reports: [], broadcasts: [], commands: [], lost: false, failStatus: 0, statsRequests: 0 };
  const at = () => new Date().toISOString();
  const event = { _id: ids.event, slug: 'p30-ui', name: 'Ngày đua RunFurther', status: 'REGISTRATION_CLOSED', location: { city: 'TP. Hồ Chí Minh', venue: 'Công viên Thống Nhất' }, dateInfo: { raceDate: '2026-12-03', registrationStart: '2026-11-01T00:00:00.000Z', registrationEnd: '2026-12-01T00:00:00.000Z' } };
  state.stations = [{ _id: ids.station, eventId: ids.event, name: 'Vạch đích', km: 21, kind: 'TIMING' }];
  state.stats = { asOf: at(), estimated: true, label: 'ước tính', startedBasis: 'CHECKED_IN_WITH_START_GUN', categories: [{ categoryId: ids.category, name: '21K', distance: 21, cutOffTimeMinutes: 240, checkedIn: 100, started: 100, finished: 40, dnf: 2, dnfPending: 3, onCourse: 58, waves: [{ wave: 'B', checkedIn: 100, started: 100, finished: 40, dnf: 2, dnfPending: 3, onCourse: 58 }] }], unassignedFinishCount: 4 };
  await page.addInitScript(({ eventId, accountId, role }) => {
    if (sessionStorage.getItem('rf_fixture_initialized')) return;
    sessionStorage.setItem('rf_fixture_initialized', '1');
    if (['EVENT_ADMIN', 'MEDICAL'].includes(role)) { sessionStorage.removeItem('rf_staff'); localStorage.setItem('rf_token', role === 'MEDICAL' ? 'fixture-medic-token' : 'fixture-owner-token'); }
    else sessionStorage.setItem('rf_staff', JSON.stringify({ eventId, id: accountId, loginCode: 'FIXTURE' }));
  }, { eventId: ids.event, accountId: ids.account, role: initialRole });
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname.replace(/^\/api/, ''), body = req.postData() ? req.postDataJSON() : {};
    const reply = (json, status = 200) => route.fulfill({ json, status, headers: { Date: new Date().toUTCString(), 'Retry-After': '2' } });
    if (req.method() === 'OPTIONS') return reply({});
    if (p === '/events/p30-ui') return reply({ event });
    if (p === '/auth/me') return reply({ user: { id: ids.account, fullName: 'Chủ giải kiểm thử', systemRole: 'RUNNER' } });
    if (p === '/notifications') return reply({ notifications: [] });
    if (p === '/admin/organizer-access') return reply({ application: { status: 'APPROVED' } });
    if (p === `/admin/events/${ids.event}`) return reply({ event, categories: [] });
    const root = `/staff/events/${ids.event}`;
    if (p === root + '/login') return reply({ staff: { id: ids.account, eventId: ids.event, accountType: state.role, employeeName: 'Người trực kiểm thử', loginCode: 'FIXTURE' } });
    if (p === root + '/session') return reply({ event, operational: true,
      staff: { id: ids.account, employeeName: 'Người trực kiểm thử', accountType: state.role, assignment: { stationId: ids.station, locationName: 'Vạch đích', km: 21, ...state.assignment } },
      raceOps: { canCreateReport: !['EVENT_ADMIN', 'STAFF_MANAGER'].includes(state.role), canReadReports: ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(state.role), canManageReports: ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(state.role), canReadBroadcasts: true, canCreateBroadcast: ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(state.role), canEditFinish: ['EVENT_ADMIN', 'TIMING'].includes(state.role), canStart: ['EVENT_ADMIN', 'TIMING'].includes(state.role), canConfirmDnf: state.role === 'EVENT_ADMIN', canCreateCheckpointPass: state.role === 'CHECKPOINT', canReviewCheckpoints: ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(state.role), canConfigureCheckpoints: ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(state.role), canConfirmDq: state.role === 'EVENT_ADMIN', canReadMedical: ['EVENT_ADMIN', 'MEDICAL'].includes(state.role), canCreateMedical: ['EVENT_ADMIN', 'MEDICAL'].includes(state.role), canCloseMedical: ['EVENT_ADMIN', 'MEDICAL'].includes(state.role) } });
    if (p === root + '/checkpoint/review') return reply({ stations: [], suspicions: [], asOf: at() });
    if (p === root + '/stations') return reply({ stations: state.stations });
    if (p === root + '/assignments') return reply({ assignments: [] });
    if (p === root + '/volunteers') return reply({ applications: [], total: 0, totalPages: 1 });
    if (p === root + '/race-ops/stats') { state.statsRequests++; return reply(state.stats); }
    if (req.method() === 'GET' && [root + '/reports', root + '/broadcasts'].includes(p)) {
      const field = p.endsWith('/reports') ? 'reports' : 'broadcasts';
      return reply({ [field]: state[field], hasMore: false, nextSince: at(), nextId: null });
    }
    if (req.method() === 'POST') {
      state.commands.push({ path: p, body });
      assert.match(body.clientId, /^[a-f\d-]{36}$/, 'Lệnh ghi phải kèm UUID');
      if (state.failStatus) return reply({ message: 'Lỗi giả lập', code: 'FIXTURE_CONFLICT', details: { revision: 2 } }, state.failStatus);
      if (p === root + '/reports') {
        let report = state.reports.find(row => row.clientId === body.clientId);
        if (!report) { report = { _id: (state.reports.length + 1).toString(16).padStart(24, '0'), eventId: ids.event, accountId: ids.account, role: state.role, stationId: ids.station, ...body, status: 'OPEN', acknowledgedBy: null, acknowledgedAt: null, closedBy: null, closedAt: null, createdAt: at(), updatedAt: at() }; state.reports.push(report); }
        if (state.lost) { state.lost = false; return route.abort('failed'); }
        return reply({ report }, 200);
      }
      if (p === root + '/broadcasts') {
        const broadcast = { _id: ids.broadcast, eventId: ids.event, ...body, createdBy: ids.account, read: false, createdAt: at(), updatedAt: at() };
        state.broadcasts.push(broadcast); return reply({ broadcast }, 201);
      }
      if (p.endsWith('/read')) { const broadcast = state.broadcasts.find(row => p.includes(row._id)); broadcast.read = true; broadcast.updatedAt = at(); return reply({ broadcast }); }
      const report = state.reports.find(row => p.includes(row._id));
      if (report) {
        report.status = p.endsWith('/ack') ? 'ACKNOWLEDGED' : 'CLOSED'; report.updatedAt = at();
        if (p.endsWith('/confirm-dnf')) return reply({ confirmation: { reportId: report._id, registrationId: '9'.repeat(24), confirmedBy: ids.account, confirmedAt: at(), clientId: body.clientId }, reportStatus: 'CLOSED', finishResult: { status: 'DNF' } });
        return reply({ report });
      }
    }
    return reply({ message: 'API chưa giả lập: ' + p }, 404);
  });
  return state;
}
async function screenshots(page, name, outputRoot = path.join('.codex-scratch', 'p30-b')) {
  const dir = path.join(outputRoot, name); fs.mkdirSync(dir, { recursive: true });
  for (const night of [false, true]) {
    const shell = page.locator('[data-station]').first();
    if (await shell.getAttribute('data-night') !== String(night)) await page.getByRole('button', { name: night ? 'Chế độ tối' : 'Chế độ sáng', exact: true }).click();
    for (const width of [390, 1440, 768, 360]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'Tràn ngang ' + width);
      // Đổi sáng/tối có transition 150ms ở ô chọn; đo giữa chừng ra màu lai giữa hai nền. Chỉ chờ transition, vì nhấp nháy báo khẩn chạy vô hạn.
      await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation instanceof CSSTransition).map(animation => animation.finished.catch(() => {}))));
      await checkRenderedContrast(page);
      if ([390, 1440].includes(width)) await page.screenshot({ path: path.join(dir, `${night ? 'toi' : 'sang'}-${width}.png`), fullPage: true });
    }
  }
}
async function checkRenderedContrast(page) {
  const pairs = await page.locator('[data-station]').first().evaluate(shell => {
    const rgb = color => { const parts = color.match(/[\d.]+/g)?.map(Number); return parts && parts.length >= 3 ? [...parts.slice(0, 3), parts[3] ?? 1] : [0, 0, 0, 0]; };
    const over = (top, bottom) => top.slice(0, 3).map((n, i) => n * top[3] + bottom[i] * (1 - top[3]));
    function bg(node) { const ancestors = []; for (let p = node; p; p = p.parentElement) ancestors.unshift(p); return ancestors.reduce((base, p) => over(rgb(getComputedStyle(p).backgroundColor), base), [255, 255, 255]); }
    const hex = color => '#' + color.map(n => Math.round(n).toString(16).padStart(2, '0')).join('');
    // Chữ SVG tô màu riêng nằm trên hình vẽ anh em (chữ cái trạm trên hình tròn), không phải trên nền thẻ cha;
    // cặp màu đó (foreground trên button của từng trạm) đã đo tĩnh trong checkContrast nên bỏ qua ở đây.
    const onShape = node => node.closest('svg') && node.getAttribute('fill') && node.getAttribute('fill') !== 'currentColor';
    return [...shell.querySelectorAll('*')].filter(node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden' && !onShape(node) &&
      ([...node.childNodes].some(child => child.nodeType === 3 && child.textContent.trim()) || (node.matches('input,textarea,select') && node.value))).map(node => {
      const style = getComputedStyle(node), background = bg(node), color = rgb(node.tagName.toLowerCase() === 'text' ? style.fill : style.color);
      return { text: (node.textContent || node.value).trim().slice(0, 60), fg: hex(over(color, background)), bg: hex(background), min: node.closest('button') ? 7 : 4.5 };
    });
  });
  for (const pair of pairs) assert.ok(contrast(pair.fg, pair.bg) >= pair.min, `Tương phản thực tế ${pair.text}: ${pair.fg}/${pair.bg} = ${contrast(pair.fg, pair.bg).toFixed(2)} < ${pair.min}`);
}
module.exports = { chromium, expect, assert, WEB, ids, fixture, screenshots, contrast, checkContrast, checkRenderedContrast, simulateMachado, stationPalettes, auditStationColors };
