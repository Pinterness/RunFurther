const { test } = require('node:test');
const assert = require('node:assert/strict');
const ui = require('../scripts/checkRaceOpsUIHelpers.cjs');
const { readFileSync } = require('node:fs');
const source = file => readFileSync(require('node:path').join(__dirname, '..', file), 'utf8');
function componentFunction(file, name, context) {
  const text = source('src/components/staff/' + file), start = text.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, 'Chưa có xử lý ' + name);
  return new Function(...Object.keys(context), text.slice(start, text.indexOf('\n  }', start) + 4) + '; return ' + name)(...Object.values(context));
}
function scriptFunction(name, context) {
  const text = source('scripts/checkRaceOpsStationsUI.js'), start = text.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, 'Chưa có bước giao diện ' + name);
  return new Function(...Object.keys(context), text.slice(start, text.indexOf('\n}', start) + 2) + '; return ' + name)(...Object.values(context));
}

test('G1 · hủy xác nhận bỏ cuộc không gửi STOP; đồng ý mới đóng ca với cảnh báo mất xếp hạng', async () => {
  const sent = [], messages = []; let accepted = false;
  const conclude = componentFunction('MedicalStation.jsx', 'conclude', { busy: false, closing: { outcome: 'STOP', treatment: 'Đã xử lý' }, selected: { _id: 'ca', bibNumber: '21K-0001' },
    window: { confirm: message => { messages.push(message); return accepted; } }, submit: async (...args) => sent.push(args),
    setBusy() {}, setError() {}, setSelected() {}, setClosing() {}, setNotice() {}, returnCaseFocus() {} });
  await conclude({ preventDefault() {} });
  assert.equal(sent.length, 0, 'Hủy xác nhận DNF phải giữ ca mở, chưa gửi STOP');
  assert.equal(messages[0], 'Xác nhận BIB 21K-0001 bỏ cuộc (DNF)? Người chạy sẽ không được xếp hạng hoặc cấp chứng nhận hoàn thành.');
  accepted = true; await conclude({ preventDefault() {} }); assert.equal(sent.length, 1); assert.equal(sent[0][1].outcome, 'STOP');
});

test('G2 · chừa khoảng cuộn bằng chiều cao thật của thanh cấp cứu kể cả khi có nút Hủy', () => {
  assert.ok(/padding-bottom:var\(--medical-footer-space/.test(source('src/components/staff/MedicalStation.module.css')), 'Chưa chừa khoảng cuộn theo chiều cao thanh cấp cứu');
  const sizes = [], scrolled = [], document = { documentElement: { style: {} }, activeElement: { getBoundingClientRect: () => ({ bottom: 720 }), scrollIntoView: options => scrolled.push(options) } };
  let height = 140;
  const medicalRoot = { current: { style: { setProperty: (...args) => sizes.push(args) }, contains: () => true } };
  const emergencyBar = { current: { getBoundingClientRect: () => ({ height, top: 844 - height }), contains: () => false } };
  const sync = componentFunction('MedicalStation.jsx', 'syncEmergencySpace', { medicalRoot, emergencyBar, document });
  sync(); assert.equal(document.documentElement.style.scrollPaddingBottom, '156px');
  height = 220; sync(); assert.equal(document.documentElement.style.scrollPaddingBottom, '236px');
  assert.deepEqual(sizes.at(-1), ['--medical-footer-space', '236px']); assert.equal(scrolled.length, 2);
});

test('G3 · mở chi tiết đưa focus tới tiêu đề, ẩn hoặc đóng trả về ca còn hiện hay tiêu đề danh sách', async () => {
  const focus = [], caseOpener = { current: null }, detailHeading = { current: { focus: () => focus.push('chi tiết') } };
  const opener = { isConnected: true, focus: () => focus.push('nút ca') }, listHeading = { current: { focus: () => focus.push('danh sách') } };
  const select = componentFunction('MedicalStation.jsx', 'selectCase', { setBusy() {}, setError() {}, setSelected() {}, setClosing() {}, active: { current: true },
    request: async () => ({ case: { treatment: 'Xử lý' } }), requestAnimationFrame: callback => callback(), caseOpener, detailHeading });
  await select({ _id: 'ca' }, opener);
  assert.deepEqual(focus, ['chi tiết'], 'Mở ca phải đưa focus khỏi nút tới tiêu đề chi tiết');
  const restore = componentFunction('MedicalStation.jsx', 'returnCaseFocus', { caseOpener, listHeading, requestAnimationFrame: callback => callback() });
  restore(); assert.equal(focus.at(-1), 'nút ca');
  opener.isConnected = false; restore(); assert.equal(focus.at(-1), 'danh sách');
});

test('G4 · lượt qua trạm chỉ đọc một thông báo có BIB và trạng thái từ khung trạm', async () => {
  const checkpoint = source('src/components/staff/CheckpointStation.jsx');
  assert.equal(/role="status"|aria-live=/.test(checkpoint), false, 'Trạm đang tạo vùng live thứ hai, đọc trùng thông báo chờ gửi');
  const notices = [], submit = componentFunction('StationShell.jsx', 'submit', { queue: { enqueue: async () => ({}), items: () => [{}] },
    offset: { current: 0 }, navigator: { onLine: false }, setError() {}, setNotice: text => notices.push(text) });
  await submit('/checkpoint/passes', { bibNumber: '21K-0001' });
  assert.match(notices[0], /21K-0001.*Đã lưu trên máy, chờ gửi/);
});

test('G5 · nút đề nghị bỏ cuộc nói rõ DNF và giải nghĩa DNS, DQ trên màn kiểm soát', () => {
  const text = source('src/components/staff/CheckpointStation.jsx');
  assert.ok(text.includes('Đề nghị bỏ cuộc (DNF) cho BIB'), 'Nút vẫn chỉ ghi Gợi ý DNF');
  assert.ok(text.includes('DNS (không xuất phát)')); assert.ok(text.includes('DQ (truất quyền)'));
});

test('C1 · nhãn trạng thái đơn tình nguyện viên trong cổng nhân sự đạt ít nhất 7:1 ở sáng và tối', () => {
  const css = source('src/components/staff/StationShell.module.css');
  const rule = /\.shell\s+:global\(\.ticket-status\)\s*\{([^}]+)\}/.exec(css)?.[1] || '';
  const foreground = /color:var\(--fg\)/.test(rule), background = /background:var\(--bg\)/.test(rule);
  for (const night of [false, true]) {
    const palette = ui.stationPalettes().find(row => row.role === 'EVENT_ADMIN' && row.night === night);
    const ratio = ui.contrast(foreground ? palette.text : '#20241e', background ? palette.background : night ? '#263426' : '#ebece5');
    assert.ok(ratio >= 7, `Nhãn trạng thái ${night ? 'tối' : 'sáng'} chỉ đạt ${ratio.toFixed(2)}:1`);
  }
});

test('C2 · tên nhãn textarea không chứa nội dung có sẵn và mỗi ô có label liên kết bằng id', () => {
  const files = require('node:fs').readdirSync(require('node:path').join(__dirname, '../src/components/staff')).filter(file => file.endsWith('.jsx'));
  for (const file of files) {
    const text = source('src/components/staff/' + file);
    if (!text.includes('<textarea')) continue;
    assert.equal(/<label\b[^>]*>(?:(?!<\/label>)[\s\S])*?<textarea\b/.test(text), false, file + ': nhãn textarea đang ôm cả nội dung có sẵn');
    for (const tag of text.matchAll(/<textarea\b[^]*?\/>/g)) assert.ok(/\bid=/.test(tag[0]), file + ': textarea thiếu id');
    assert.ok(/\buseId\(/.test(text), file + ': id phải riêng cho mỗi bản component');
  }
});

test('C3 · hai BIB chưa qua trong dữ liệu giả có mã vé khác nhau để React không trùng key', async () => {
  const routes = [], page = { route: async (path, handle) => routes.push({ path, handle }) }, state = {};
  const fixture = scriptFunction('checkpointFixture', { ids: ui.ids, assert });
  await fixture(page, state);
  const route = routes.find(row => row.path instanceof RegExp); let response;
  await route.handle({ request: () => ({ method: () => 'GET', url: () => 'http://localhost/api/staff/events/e/checkpoint' }), fulfill: data => { response = data.json; } });
  const missing = response.categories.flatMap(row => row.missing);
  assert.equal(missing.length, 2);
  assert.equal(new Set(missing.map(row => row.registrationId)).size, missing.length, 'Dữ liệu giả đang dùng cùng mã 999…9 cho hai BIB khác nhau');
});

test('C5 · bộ lọc ca y tế dùng nhóm nút phụ và trạng thái chọn thay cho ba nút đỏ chính', () => {
  const view = source('src/components/staff/MedicalStation.jsx'), css = source('src/components/staff/MedicalStation.module.css');
  assert.ok(view.includes('role="group" aria-label="Lọc ca y tế"'), 'Chưa có nhóm lọc ca y tế kiểu phụ');
  assert.ok(/aria-pressed=\{listStatus === 'OPEN'\}/.test(view)); assert.ok(/aria-pressed=\{listStatus === 'CLOSED'\}/.test(view));
  const rule = /\.medical\s+\.filters\s+button\s*\{([^}]+)\}/.exec(css)?.[1] || '';
  assert.ok(rule.includes('background:var(--bg)') && rule.includes('color:var(--fg)'), 'Bộ lọc vẫn mang màu nút đỏ chính');
});

test('Task 18 · mô phỏng Machado giữ đen, trắng và xám trung tính ở cả ba dạng mù màu', () => {
  assert.equal(typeof ui.simulateMachado, 'function', 'Chưa có mô phỏng Machado 2009');
  for (const kind of ['protanopia', 'deuteranopia', 'tritanopia']) {
    for (const color of ['#000000', '#FFFFFF', '#808080']) assert.equal(ui.simulateMachado(color, kind), color);
  }
});

test('Task 18 · Machado nhân trên RGB tuyến tính rồi chuyển lại sRGB, có chặn ngoài gamut', () => {
  assert.equal(typeof ui.simulateMachado, 'function', 'Chưa có mô phỏng Machado 2009');
  assert.equal(ui.simulateMachado('#FF0000', 'protanopia'), '#6D5F00');
  assert.equal(ui.simulateMachado('#FF0000', 'deuteranopia'), '#A39000');
  assert.equal(ui.simulateMachado('#FF0000', 'tritanopia'), '#FF000F');
  assert.throws(() => ui.simulateMachado('#FF0000', 'khac'), /Machado/);
});

test('Task 18 · đo đủ bảy bản sắc sáng và tối theo màu thật của khung trạm', () => {
  assert.equal(typeof ui.stationPalettes, 'function', 'Chưa đọc bảng màu thật của bảy bản sắc');
  assert.equal(typeof ui.auditStationColors, 'function', 'Chưa kiểm tương phản và hai cặp màu dễ lẫn');
  const palettes = ui.stationPalettes(), report = ui.auditStationColors(palettes);
  assert.equal(palettes.length, 14);
  for (const night of [false, true]) {
    const rows = report.contrast.filter(row => row.night === night);
    assert.equal(rows.length, 7);
    for (const row of rows) {
      assert.ok(row.button >= 7, row.role + ' · nút chưa đạt 7:1');
      assert.ok(row.body >= 4.5 && row.muted >= 4.5, row.role + ' · chữ chưa đạt AA');
    }
  }
  assert.equal(palettes.find(row => row.role === 'MEDICAL' && row.night).button, '#FF7B7B');
  assert.equal(palettes.find(row => row.role === 'TIMING' && !row.night).background, '#121212');
  assert.equal(report.simulations.length, 42);
  assert.equal(report.pairs.length, 12);
  for (const row of report.pairs) { assert.notEqual(row.first, row.second); assert.ok(row.distance > 0); }
});

test('Task 18 · báo lỗi khi chữ thường dưới AA hoặc nút chính dưới 7:1', () => {
  assert.equal(typeof ui.auditStationColors, 'function', 'Chưa kiểm tương phản và hai cặp màu dễ lẫn');
  for (const change of [{ foreground: '#888888' }, { text: '#BBBBBB' }, { muted: '#BBBBBB' }]) {
    const palettes = ui.stationPalettes().map(row => row.role === 'MEDICAL' && !row.night ? { ...row, ...change } : row);
    assert.throws(() => ui.auditStationColors(palettes), /Tương phản/);
  }
});

test('Task 18 · chặn hai cặp màu trùng sau mô phỏng ở cả sáng và tối', () => {
  assert.equal(typeof ui.auditStationColors, 'function', 'Chưa kiểm tương phản và hai cặp màu dễ lẫn');
  for (const night of [false, true]) {
    for (const [first, second] of [['MEDICAL', 'CHECKPOINT'], ['WATER_STATION', 'VOLUNTEER']]) {
      const palettes = ui.stationPalettes(), color = palettes.find(row => row.role === first && row.night === night);
      const duplicate = palettes.map(row => row.role === second && row.night === night ? { ...row, button: color.button, foreground: color.foreground } : row);
      assert.throws(() => ui.auditStationColors(duplicate), /trùng màu.*Machado/);
    }
  }
});
