// P30 B · Claude chạy khi web đã sẵn sàng; Codex chỉ node --check theo Q07.
const { chromium, expect, assert, WEB, ids, fixture, screenshots: captureScreenshots, checkContrast, auditStationColors, contrast } = require('./checkRaceOpsUIHelpers.cjs');
const { SUPPLIES, supplySeverity } = require('../src/lib/staffSupplies.cjs');
const fs = require('node:fs');
const path = require('node:path');
const SHOTS = path.join('.codex-scratch', 'p30-b2');
const duplicateKeyErrors = [];
function watchDuplicateKeys(page) {
  page.on('console', message => { if (message.type() === 'error' && /same key/i.test(message.text())) duplicateKeyErrors.push(message.text()); });
}
const screenshots = async (page, name) => {
  const problems = await page.locator('textarea').evaluateAll(nodes => nodes.filter(node => !node.id || !node.labels.length || [...node.labels].some(label => label.contains(node))).map(node => node.id || 'textarea thiếu id'));
  assert.deepEqual(problems, [], 'Nhãn textarea phải tách khỏi nội dung và liên kết bằng id');
  return captureScreenshots(page, name, SHOTS);
};

async function setup(page, role) {
  watchDuplicateKeys(page);
  const state = await fixture(page, role);
  state.stations = [{ _id: ids.station, name: 'Trạm nước 2', km: 5, kind: 'WATER_STATION' }];
  await page.route('**/api/staff/events/*/water', route => {
    const supplies = {};
    for (const report of state.reports) if (report.kind === 'SUPPLY') supplies[report.payload.item] = { level: report.payload.level, occurredAt: report.occurredAt };
    return route.fulfill({ json: { estimated: true, stations: [{ ...state.stations[0], remainingEstimate: 38, supplies }] } });
  });
  await medicalFixture(page, state);
  await checkpointFixture(page, state);
  return state;
}
async function checkpointFixture(page, state) {
  const registrationId = '9'.repeat(24), startedAt = new Date(Date.now() - 120 * 60000).toISOString();
  const runnerId = bib => Number(bib.split('-').at(-1)).toString(16).padStart(24, '0');
  state.checkpointPasses = []; state.checkpointCommands = []; state.checkpointReceipts = new Map(); state.checkpointCutoffs = [{ categoryId: ids.category, minutesAfterGun: 60 }];
  state.checkpointRecorded = 4; state.checkpointFinished = 5; state.checkpointDq = false;
  await page.route('**/api/staff/events/*/stations/*/cutoffs', async route => {
    state.checkpointCutoffs = route.request().postDataJSON().cutoffs;
    return route.fulfill({ json: { station: { checkpointCutoffs: state.checkpointCutoffs } } });
  });
  await page.route(/\/api\/staff\/events\/[^/]+\/checkpoint(?:\/.*)?$/, async route => {
    const req = route.request(), part = new URL(req.url()).pathname.split('/checkpoint')[1];
    const reply = (json, status = 200) => route.fulfill({ json, status, headers: { Date: new Date().toUTCString() } });
    const station = { stationId: ids.station, name: 'Trạm kiểm soát', km: 15, categories: [{ categoryId: ids.category, name: '21K', distance: 21 }],
      checkpointCutoffs: state.checkpointCutoffs, finished: state.checkpointFinished, recordedFinished: state.checkpointRecorded,
      recordingRate: state.checkpointFinished ? state.checkpointRecorded / state.checkpointFinished : null,
      flagEnabled: state.checkpointFinished > 0 && state.checkpointRecorded / state.checkpointFinished >= 0.8 };
    if (req.method() === 'GET' && part === '/review') return reply({ asOf: new Date().toISOString(), stations: [station], latePasses: state.checkpointPasses.filter(row => row.late).map(row => ({ ...row, stationName: station.name })), suspicions: state.checkpointDq || !station.flagEnabled ? [] : [{ registrationId, bibNumber: '21K-0005', fullName: 'Người cần đối chiếu', categoryName: '21K', wave: 'B', expectedRevision: 3, missingStations: [{ stationId: ids.station, name: station.name, km: 15 }] }] });
    if (req.method() === 'GET' && !part) {
      const passed = state.checkpointPasses.length, cutoffAt = new Date(Date.parse(startedAt) + 60 * 60000).toISOString();
      return reply({ asOf: new Date().toISOString(), station: { _id: ids.station, name: station.name, km: 15 }, latePasses: state.checkpointPasses.filter(row => row.late), categories: [{ categoryId: ids.category, name: '21K', distance: 21, minutesAfterGun: 60, passed, notPassed: 2 - passed,
        waves: [{ wave: 'B', startedAt, cutoffAt, overdue: true, passed, notPassed: 2 - passed }], missing: ['21K-0001', '21K-0002'].filter(bib => !state.checkpointPasses.some(row => row.bibNumber === bib)).map(bibNumber => ({ registrationId: runnerId(bibNumber), bibNumber, wave: 'B', cutoffAt, overdue: true, canSuggestDnf: true, resultStatus: null })) }] });
    }
    const body = req.postDataJSON(); state.checkpointCommands.push({ part, body });
    let receipt = state.checkpointReceipts.get(body.clientId), status = 200;
    if (!receipt && part === '/passes') {
      assert.equal(state.role, 'CHECKPOINT'); assert.equal(body.stationId, ids.station); assert.ok(Number.isFinite(Date.parse(body.passedAt)));
      const previous = state.checkpointPasses.find(row => row.bibNumber === body.bibNumber);
      const cutoffAt = new Date(Date.parse(startedAt) + 60 * 60000).toISOString();
      const pass = previous || { _id: runnerId(body.bibNumber), registrationId: runnerId(body.bibNumber), stationId: ids.station, passedAt: body.passedAt, bibNumber: body.bibNumber, cutoffAt, late: Date.parse(body.passedAt) > Date.parse(cutoffAt) };
      if (!previous) { state.checkpointPasses.push(pass); status = 201; }
      receipt = { pass, duplicate: !!previous };
    } else if (!receipt && part === '/' + registrationId + '/dq') {
      assert.equal(state.role, 'EVENT_ADMIN'); assert.equal(body.expectedRevision, 3); assert.ok(body.reason.trim());
      state.checkpointDq = true; receipt = { finishResult: { status: 'DQ' } };
    }
    if (!receipt) return reply({ message: 'Lệnh checkpoint chưa giả lập' }, 404);
    state.checkpointReceipts.set(body.clientId, receipt);
    if (state.checkpointLost) { state.checkpointLost = false; return route.abort('failed'); }
    return reply(receipt, status);
  });
}

async function checkCheckpoint(browser) {
  const context = await browser.newContext(), page = await context.newPage(), state = await setup(page, 'CHECKPOINT');
  state.assignment = { stationId: ids.station, locationName: 'Trạm kiểm soát', km: 15 };
  await page.goto(WEB + '/events/p30-ui/staff/checkpoint');
  const form = page.getByRole('form', { name: 'Ghi BIB qua trạm', exact: true });
  await expect(page.getByRole('heading', { name: 'Không ai bị bỏ lại trên đường', exact: true })).toBeVisible();
  await expect(page.getByText('Đã quá giờ', { exact: false })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Đề nghị bỏ cuộc (DNF) cho BIB 21K-0002', exact: true }).click();
  await expect.poll(() => state.reports.filter(row => row.kind === 'DNF_PENDING').length).toBe(1);
  const input = form.getByLabel('BIB qua trạm', { exact: true });
  await input.fill('21K-0001'); state.checkpointLost = true; await input.press('Enter');
  await expect.poll(() => state.checkpointCommands.length).toBeGreaterThanOrEqual(2);
  assert.deepEqual(state.checkpointCommands[0].body, state.checkpointCommands[1].body); assert.equal(state.checkpointPasses.length, 1);
  await input.fill('21K-0001'); await input.press('Enter');
  await expect(form.getByLabel('Trạng thái lượt qua trạm', { exact: true })).toContainText('Đã qua lúc'); assert.equal(state.checkpointPasses.length, 1);
  await expect(page.getByRole('region', { name: 'Lượt qua sau giờ khống chế', exact: true })).toContainText('21K-0001');
  await context.setOffline(true); await input.fill('21K-0002'); await input.press('Enter');
  await expect(form.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveCount(1);
  await expect(page.getByRole('status')).toContainText('21K-0002 · Đã lưu trên máy, chờ gửi');
  await context.setOffline(false); await expect.poll(() => state.checkpointPasses.length).toBe(2);
  await expect(page.getByRole('status')).toContainText('21K-0002 · Đã gửi lượt qua trạm');
  await expect(page.getByRole('progressbar', { name: 'Tiến độ 21K', exact: true })).toHaveAttribute('value', '2');
  assert.ok((await form.getByRole('button', { name: 'Ghi qua trạm', exact: true }).boundingBox()).height >= 56);
  await screenshots(page, 'kiem-soat');
  state.role = 'WATER_STATION'; await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'không có quyền mở màn Kiểm soát' })).toBeVisible();
  await expect(form).toHaveCount(0); await context.close();
}

async function checkCheckpointReview(browser) {
  const context = await browser.newContext(), page = await context.newPage(), state = await setup(page, 'EVENT_ADMIN');
  state.checkpointPasses.push({ _id: ids.report, registrationId: '1'.repeat(24), bibNumber: '21K-0001', late: true, passedAt: new Date().toISOString() });
  await page.goto(WEB + '/events/p30-ui/staff/ops');
  const panel = page.getByRole('region', { name: 'Đối chiếu trạm kiểm soát', exact: true });
  await expect(panel.getByText('4 / 5 người đã về đích · 80%', { exact: true })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Đối chiếu lượt qua sau giờ khống chế', exact: true })).toContainText('21K-0001');
  state.checkpointRecorded = 3; await page.reload();
  await expect(panel.getByText('Tỉ lệ dưới 80% · đã tắt cờ thiếu trạm.', { exact: true })).toBeVisible();
  await expect(panel.getByRole('form', { name: 'Xác nhận DQ 21K-0005', exact: true })).toHaveCount(0);
  state.checkpointFinished = 0; state.checkpointRecorded = 0; await page.reload();
  await expect(panel.getByText('Chưa có người về đích · chưa tính tỉ lệ', { exact: true })).toBeVisible();
  state.checkpointRecorded = 4; state.checkpointFinished = 5; await page.reload();
  const cutoff = panel.getByRole('form', { name: 'Giờ khống chế Trạm kiểm soát', exact: true });
  await cutoff.getByLabel('21K · phút sau giờ súng', { exact: true }).fill('75');
  await cutoff.getByRole('button', { name: 'Lưu giờ khống chế', exact: true }).click();
  await expect.poll(() => state.checkpointCutoffs[0].minutesAfterGun).toBe(75);
  await screenshots(page, 'doi-chieu-kiem-soat');
  state.role = 'STAFF_MANAGER'; await page.reload();
  await expect(panel.getByRole('form', { name: 'Xác nhận DQ 21K-0005', exact: true })).toHaveCount(0);
  state.role = 'EVENT_ADMIN'; await page.reload();
  const dq = panel.getByRole('form', { name: 'Xác nhận DQ 21K-0005', exact: true });
  await dq.getByRole('textbox', { name: 'Lý do truất quyền', exact: true }).fill('Đã xem xét bằng chứng thiếu trạm');
  page.once('dialog', dialog => dialog.accept());
  await dq.getByRole('button', { name: 'Xác nhận DQ', exact: true }).click();
  await expect.poll(() => state.checkpointDq).toBe(true); await expect(dq).toHaveCount(0);
  await context.close();
}
async function medicalFixture(page, state) {
  state.medicalCases = []; state.medicalCommands = []; state.medicalReceipts = new Map(); state.retentionDays = 90;
  await page.route('**/api/staff/events/*/health-alerts*', route => route.fulfill({ json: { reports: state.reports.filter(row => row.payload?.needsMedical), hasMore: false, nextSince: new Date().toISOString(), nextId: null } }));
  await page.route('**/api/staff/events/*/medical/**', async route => {
    const req = route.request(), url = new URL(req.url()), part = url.pathname.split('/medical/')[1], body = req.postData() ? req.postDataJSON() : {};
    const reply = (json, status = 200) => route.fulfill({ json, status, headers: { Date: new Date().toUTCString(), 'Cache-Control': 'no-store' } });
    if (!['MEDICAL', 'EVENT_ADMIN'].includes(state.role)) return reply({ message: 'Không có quyền Y tế' }, 403);
    assert.equal(req.headers()['x-login-code'], undefined, 'Y tế phải dùng tài khoản thật');
    assert.match(req.headers().authorization, /^Bearer /);
    if (req.method() === 'GET') {
      if (part === 'cases') return reply({ cases: state.medicalCases.filter(row => row.status === (url.searchParams.get('status') || 'OPEN')), nextId: null, hasMore: false });
      if (part.startsWith('cases/')) return reply({ case: state.medicalCases.find(row => row._id === part.split('/')[1]) });
      if (part === 'runner') return reply({ runner: { registrationId: '8'.repeat(24), bibNumber: url.searchParams.get('bibNumber'), emergencyContact: 'Người liên hệ từ vé', emergencyPhone: '0912345678' } });
      if (part === 'retention') return reply({ days: state.retentionDays, purgeAt: new Date(Date.now() + state.retentionDays * 86400000).toISOString() });
      if (part === 'stats') return reply({ stats: state.medicalCases.map(row => ({ problem: row.problem, triage: row.triage, count: 1 })) });
      if (part === 'access-log') return reply({ entries: [{ _id: '7'.repeat(24), caseId: state.medicalCases[0]?._id, userId: ids.account, readerName: 'Y tế kiểm thử', action: 'READ', accessedAt: new Date().toISOString() }], hasMore: false, nextId: null });
    }
    if (req.method() === 'PUT' && part === 'retention') { state.retentionDays = body.days; return reply({ days: body.days, purgeAt: new Date(Date.now() + body.days * 86400000).toISOString() }); }
    assert.match(body.clientId, /^[a-f\d-]{36}$/);
    state.medicalCommands.push({ part, body });
    let receipt = state.medicalReceipts.get(body.clientId);
    if (!receipt) {
      const sendAlert = notifyAll => {
        state.reports.push({ _id: (state.reports.length + 1).toString(16).padStart(24, '0'), stationName: 'Trạm Y tế', stationKm: 10, status: 'OPEN', kind: 'URGENT', severity: 'HIGH', occurredAt: new Date().toISOString(), updatedAt: new Date().toISOString(), payload: { reason: 'Cần xe cứu thương', needsMedical: true, location: 'Trạm Y tế · km 10' } });
        if (notifyAll) state.broadcasts.push({ _id: (state.broadcasts.length + 100).toString(16).padStart(24, '0'), message: 'Cần hỗ trợ khẩn tại Trạm Y tế · km 10', read: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      };
      let caseId = null, action;
      if (part === 'cases') {
        caseId = (state.medicalCases.length + 1).toString(16).padStart(24, '0'); action = 'CREATE';
        state.medicalCases.push({ ...body, _id: caseId, status: 'OPEN', emergencyContact: 'Người liên hệ từ vé', emergencyPhone: '0912345678' });
        if (body.problem === 'CARDIAC_ARREST' && !state.medicalReceipts.has(body.alertClientId)) sendAlert(true);
      } else if (part.endsWith('/close')) {
        caseId = part.split('/')[1]; action = 'CLOSE'; Object.assign(state.medicalCases.find(row => row._id === caseId), body, { status: 'CLOSED' });
      } else if (part === 'ambulance') { action = 'AMBULANCE'; sendAlert(body.notifyAll); }
      else return reply({ message: 'Lệnh Y tế chưa giả lập' }, 404);
      receipt = { clientId: body.clientId, caseId, action }; state.medicalReceipts.set(body.clientId, receipt);
    }
    if (state.medicalLost) { state.medicalLost = false; return route.abort('failed'); }
    return reply({ receipt }, receipt.action === 'CLOSE' ? 200 : 201);
  });
}

async function checkMedical(browser) {
  const context = await browser.newContext(), page = await context.newPage(), state = await setup(page, 'MEDICAL');
  state.stations = [{ _id: ids.station, name: 'Trạm Y tế', kind: 'MEDICAL', km: 10 }];
  await page.goto(WEB + '/events/p30-ui/staff/medical');
  await expect(page.getByRole('heading', { name: 'An toàn qua từng ca trực', exact: true })).toBeVisible();
  const filters = page.getByRole('group', { name: 'Lọc ca y tế', exact: true });
  await expect(filters.getByRole('button')).toHaveCount(3);
  await expect(filters.getByRole('button', { name: 'Ca đang mở', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await filters.getByRole('button', { name: 'Ca đã đóng', exact: true }).click();
  await expect(filters.getByRole('button', { name: 'Ca đã đóng', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await filters.getByRole('button', { name: 'Ca đang mở', exact: true }).click();
  const form = page.getByRole('form', { name: 'Mở ca y tế', exact: true });
  assert.match(await form.getByRole('combobox', { name: 'Vấn đề', exact: true }).locator('option').nth(1).textContent(), /Ngừng tim.*CPR.*AED/);
  await form.getByLabel('BIB (nếu biết)', { exact: true }).fill('21K-0001');
  await form.getByRole('button', { name: 'Xem liên hệ khẩn cấp', exact: true }).click();
  await expect(form.getByRole('link', { name: '0912345678', exact: true })).toBeVisible();
  await form.getByRole('button', { name: 'Vàng', exact: true }).click();
  await form.getByRole('combobox', { name: 'Vấn đề', exact: true }).selectOption('CRAMP');
  await form.getByRole('textbox', { name: 'Ghi chú vấn đề', exact: true }).fill('Ghi chú y tế kín trong phiếu');
  await form.getByRole('textbox', { name: 'Xử lý ban đầu', exact: true }).fill('Xử lý riêng tại trạm');
  state.medicalLost = true;
  await form.getByRole('button', { name: 'Lưu ca y tế', exact: true }).click();
  await expect.poll(() => state.medicalCommands.filter(row => row.part === 'cases').length).toBeGreaterThanOrEqual(2);
  const replay = state.medicalCommands.filter(row => row.part === 'cases'); assert.deepEqual(replay[0].body, replay[1].body);
  assert.ok(Number.isFinite(Date.parse(replay[0].body.occurredAt)), 'Ca giữ giờ bấm qua lần gửi lại');
  assert.equal(state.medicalCases.length, 1);
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('rf_race_ops_queue:')).every(([, value]) => JSON.parse(value).length === 0))).toBe(true);
  assert.equal(await page.evaluate(() => JSON.stringify(Object.values(localStorage)).includes('Ghi chú y tế kín')), false);
  await page.getByRole('button', { name: 'Mở ca 21K-0001', exact: true }).click();
  const detailTitle = page.getByRole('region', { name: 'Chi tiết ca y tế', exact: true }).getByRole('heading', { level: 3 });
  await expect(detailTitle).toBeFocused();
  await page.getByRole('button', { name: 'Ẩn chi tiết ca', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mở ca 21K-0001', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Mở ca 21K-0001', exact: true }).click(); await expect(detailTitle).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  const sticky = page.locator('footer[aria-label="Gọi hỗ trợ khẩn"]'), hideCase = page.getByRole('button', { name: 'Ẩn chi tiết ca', exact: true });
  for (const armed of [false, true]) {
    if (armed) await sticky.getByRole('button', { name: 'Cần xe cứu thương', exact: true }).click();
    await hideCase.focus();
    await expect.poll(async () => {
      const button = await hideCase.boundingBox(), bar = await sticky.boundingBox();
      return button.y >= 0 && button.y + button.height <= bar.y;
    }).toBe(true);
    assert.ok(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom)) >= (await sticky.boundingBox()).height);
  }
  await sticky.getByRole('button', { name: 'Hủy', exact: true }).click();
  const conclusion = page.getByRole('form', { name: 'Kết luận ca y tế', exact: true });
  await expect(conclusion.getByRole('textbox', { name: 'Xử lý và ghi chú kết luận', exact: true })).toHaveAccessibleName('Xử lý và ghi chú kết luận');
  await conclusion.getByRole('combobox', { name: 'Kết luận', exact: true }).selectOption('STOP');
  await conclusion.getByRole('textbox', { name: 'Xử lý và ghi chú kết luận', exact: true }).fill('Đã xử lý, dừng cuộc đua');
  const stop = conclusion.getByRole('button', { name: 'Xác nhận bỏ cuộc (DNF) và đóng ca', exact: true });
  const commandsBeforeStop = state.medicalCommands.length;
  page.once('dialog', dialog => { assert.equal(dialog.message(), 'Xác nhận BIB 21K-0001 bỏ cuộc (DNF)? Người chạy sẽ không được xếp hạng hoặc cấp chứng nhận hoàn thành.'); return dialog.dismiss(); });
  await stop.click(); assert.equal(state.medicalCommands.length, commandsBeforeStop); assert.equal(state.medicalCases[0].status, 'OPEN');
  await expect(conclusion).toBeVisible();
  page.once('dialog', dialog => dialog.accept()); await stop.click();
  await expect.poll(() => state.medicalCases[0].status).toBe('CLOSED');
  await expect(page.getByRole('region', { name: 'Danh sách ca y tế', exact: true }).getByRole('heading', { name: 'Ca đang mở', exact: true })).toBeFocused();
  const emergency = page.locator('footer[aria-label="Gọi hỗ trợ khẩn"]');
  const ambulanceCount = () => state.medicalCommands.filter(row => row.part === 'ambulance').length;
  await emergency.getByRole('button', { name: 'Cần xe cứu thương', exact: true }).click();
  assert.equal(ambulanceCount(), 0);
  await emergency.getByRole('button', { name: 'Hủy', exact: true }).click(); assert.equal(ambulanceCount(), 0);
  await emergency.getByRole('button', { name: 'Cần xe cứu thương', exact: true }).click();
  await page.waitForTimeout(3100);
  await expect(emergency.getByRole('button', { name: 'Cần xe cứu thương', exact: true })).toBeVisible();
  await emergency.getByRole('button', { name: 'Cần xe cứu thương', exact: true }).click(); assert.equal(ambulanceCount(), 0);
  await emergency.getByRole('button', { name: 'Chạm lần nữa trong 3 giây để gọi', exact: true }).click();
  await expect.poll(ambulanceCount).toBe(1);
  const reportsBefore = state.reports.length;
  await form.getByRole('textbox', { name: 'Mô tả người chưa rõ BIB', exact: true }).fill('Áo xanh tại lều');
  await form.getByRole('button', { name: 'Đỏ', exact: true }).click();
  await form.getByRole('combobox', { name: 'Vấn đề', exact: true }).selectOption('CARDIAC_ARREST');
  await expect.poll(() => state.broadcasts.length).toBe(1);
  await form.getByRole('button', { name: 'Lưu ca y tế', exact: true }).click();
  await expect.poll(() => state.medicalCases.length).toBe(2); assert.equal(state.reports.length, reportsBefore + 1);
  assert.doesNotMatch(JSON.stringify({ reports: state.reports, broadcasts: state.broadcasts }), /Ghi chú y tế kín|Xử lý riêng|21K-0001|CARDIAC_ARREST|Ngừng tim/);
  await page.getByRole('button', { name: 'Xem nhật ký truy cập', exact: true }).click();
  const audit = page.getByLabel('Nhật ký truy cập y tế', { exact: true });
  await expect(audit).toContainText('Tài khoản Y tế kiểm thử'); await expect(audit).toContainText('Ca 000001');
  await expect(audit).not.toContainText(ids.account); await expect(audit).not.toContainText(state.medicalCases[0]._id);
  await expect(page.getByText('Nhật ký chỉ ghi tài khoản, thời gian và mã ca.', { exact: true })).toBeVisible();
  assert.ok((await emergency.getByRole('button', { name: 'Cần xe cứu thương', exact: true }).boundingBox()).height >= 64);
  await screenshots(page, 'y-te');
  state.role = 'WATER_STATION'; await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'không có quyền mở màn Y tế' })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Mở ca y tế', exact: true })).toHaveCount(0);
  await context.close();
}
async function checkWater(browser) {
  const context = await browser.newContext(), page = await context.newPage(), state = await setup(page, 'WATER_STATION');
  await page.goto(WEB + '/events/p30-ui/staff/water');
  await expect(page.getByRole('heading', { name: 'Giữ đầy từng ly nước' })).toBeVisible();
  await expect(page.getByText('38', { exact: true })).toBeVisible();
  for (const label of Object.values(SUPPLIES)) await expect(page.getByRole('region', { name: label, exact: true })).toBeVisible();
  const water = page.getByRole('region', { name: 'Nước', exact: true });
  await water.getByRole('button', { name: 'Hết', exact: true }).click();
  await expect.poll(() => state.reports.filter(row => row.kind === 'SUPPLY').length).toBe(1);
  assert.equal(supplySeverity(state.reports[0].payload.item, state.reports[0].payload.level), 'HIGH');
  await expect(water.getByRole('button', { name: 'Hết', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Người chạy cần trợ giúp', exact: true }).click();
  await expect.poll(() => state.reports.some(row => row.payload.needsMedical === true)).toBe(true);
  await context.setOffline(true);
  await water.getByRole('button', { name: 'Sắp hết', exact: true }).click();
  await expect(water.getByText('Đã lưu trên máy, chờ gửi', { exact: true })).toBeVisible();
  await context.setOffline(false);
  await expect.poll(() => state.reports.filter(row => row.kind === 'SUPPLY').length).toBe(2);
  state.lost = true;
  await page.getByRole('region', { name: 'Đá lạnh', exact: true }).getByRole('button', { name: 'Hết', exact: true }).click();
  await expect.poll(() => state.commands.filter(row => row.body.payload?.item === 'ICE').length).toBeGreaterThanOrEqual(2);
  const replay = state.commands.filter(row => row.body.payload?.item === 'ICE');
  assert.deepEqual(replay[0].body, replay[1].body);
  assert.equal(state.reports.filter(row => row.payload?.item === 'ICE').length, 1);
  await screenshots(page, 'tiep-nuoc');
  state.role = 'TIMING'; await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'không có quyền mở trạm Tiếp nước' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Giữ đầy từng ly nước' })).toHaveCount(0);
  state.role = 'EVENT_ADMIN'; await page.goto(WEB + '/events/p30-ui/staff/ops');
  await expect(page.getByRole('region', { name: 'Kho tất cả trạm nước' })).toBeVisible();
  await context.close();
}
async function checkMedicalApi(browser, includeStations = false) {
  process.env.JWT_SECRET = 'kiem-giao-dien-y-te';
  const mongoose = require('mongoose');
  const { app } = require('../src/backend/server');
  const { createBackendHarness } = require('../tests/helpers/backendHarness');
  const { assertDevUri } = require('./seedRaceDay');
  const Case = require('../src/backend/models/MedicalCase'), Access = require('../src/backend/models/MedicalAccessLog');
  const Report = require('../src/backend/models/StationReport'), Broadcast = require('../src/backend/models/OpsBroadcast');
  const contexts = [], errors = [];
  let rejectListen;
  const listenError = new Promise((resolve, reject) => { rejectListen = reject; });
  const harness = createBackendHarness({ dbName: 'runfurther_dev', app: { listen: () => {
    const server = app.listen(5000, '127.0.0.1');
    server.once('error', error => rejectListen(error.code === 'EADDRINUSE' ? Error('Cổng 5000 đang bận. Tắt API dev trước khi chạy script kiểm Y tế.') : error));
    return server;
  } } });
  const originalConnect = mongoose.connect;
  try {
    // Kiểm trước khi kết nối; URI do harness tạo chỉ tới MongoDB trong bộ nhớ, không lấy từ môi trường.
    mongoose.connect = function(uri, options) { assertDevUri(uri); return originalConnect.call(this, uri, options); };
    try { await Promise.race([harness.start(), listenError]); } finally { mongoose.connect = originalConnect; }
    const { race, actor, ticket } = require('../tests/helpers/raceStationFixtures').fixtures(harness);
    const f = await race(), user = await harness.createUser({ fullName: 'Y tế kiểm giao diện' });
    const who = await actor(f, 'MEDICAL', { user, km: 10 });
    const anotherUser = await harness.createUser(), another = await actor(f, 'MEDICAL', { user: anotherUser, station: who.station, km: 10 });
    const reg = await ticket(f, { runnerProfile: { fullName: 'Người chạy thử Y tế', email: f.owner.email, phone: '0900000000', emergencyContact: 'Người liên hệ trên vé', emergencyPhone: '0912345678' } });
    const pinLogin = await harness.request(f.path + '/login', { method: 'POST', body: { loginCode: who.account.loginCode } }); assert.equal(pinLogin.status, 403);
    for (const role of ['WATER_STATION', 'TIMING', 'STAFF_MANAGER']) {
      const denied = await actor(f, role); assert.equal((await harness.request(f.path + '/medical/cases', denied.auth)).status, 403);
    }
    async function openPage(identity) {
      const context = await browser.newContext({ viewport: { width: 390, height: 1000 }, serviceWorkers: 'block' }); contexts.push(context);
      await context.addInitScript(identity => {
        sessionStorage.removeItem('rf_staff');
        if (identity.token) { localStorage.setItem('rf_token', identity.token); localStorage.setItem('rf_user', JSON.stringify({ id: identity.id, fullName: identity.fullName, systemRole: 'RUNNER' })); }
        else if (identity.loginCode) sessionStorage.setItem('rf_staff', JSON.stringify(identity));
      }, identity);
      const page = await context.newPage(); watchDuplicateKeys(page); page.setDefaultTimeout(30000); page.on('pageerror', error => errors.push(error.message));
      return page;
    }
    const page = await openPage(user), root = '/api' + f.path;
    const publicPage = await openPage({});
    await publicPage.goto(WEB + `/events/${f.event.slug}/results`);
    const resultRow = publicPage.locator('.results-table tbody tr').filter({ hasText: reg.bibNumber });
    // Người chưa có kết quả xuất hiện thành DNF sau đóng ca; Y tế không được ghi đè người đã về đích.
    await expect(resultRow).toHaveCount(0);
    const stationPages = includeStations ? await checkStationActions({ f, actor, reg, harness, openPage, root }) : [];
    // Báo khẩn Điều phối đã có trong DB trước khi Y tế tạo báo khẩn riêng.
    const reportsBeforeMedical = await Report.countDocuments({ eventId: f.event._id });
    const alertsBeforeMedical = await Report.countDocuments({ eventId: f.event._id, 'payload.needsMedical': true });
    const queueKey = `rf_race_ops_queue:v1:${f.event._id}:${who.account._id}`;
    const pending = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || '[]'), queueKey);
    async function sent(suffix, action, status) {
      const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === root + suffix && response.request().method() === 'POST' && response.status() !== 429, { timeout: 90000 });
      const [response] = await Promise.all([responsePromise, action()]);
      assert.equal(new URL(response.url()).port, '5000'); assert.equal(response.status(), status);
      const result = await response.json(); assert.deepEqual(Object.keys(result), ['receipt']);
      await expect.poll(pending, { timeout: 90000 }).toEqual([]); return result;
    }
    await page.goto(WEB + `/events/${f.event.slug}/staff/medical`);
    const form = page.getByRole('form', { name: 'Mở ca y tế', exact: true });
    await form.getByLabel('BIB (nếu biết)', { exact: true }).fill(reg.bibNumber);
    await form.getByRole('button', { name: 'Xem liên hệ khẩn cấp', exact: true }).click();
    await expect(form.getByText('Người liên hệ trên vé', { exact: true })).toBeVisible();
    await expect(form.getByRole('link', { name: '0912345678', exact: true })).toBeVisible();
    await form.getByRole('button', { name: 'Vàng', exact: true }).click();
    await form.getByRole('combobox', { name: 'Vấn đề', exact: true }).selectOption('CRAMP');
    await form.getByRole('textbox', { name: 'Ghi chú vấn đề', exact: true }).fill('Ghi chú kín kiểm API thật');
    await form.getByRole('textbox', { name: 'Xử lý ban đầu', exact: true }).fill('Đang theo dõi riêng');
    const opened = await sent('/medical/cases', () => form.getByRole('button', { name: 'Lưu ca y tế', exact: true }).click(), 201);
    assert.equal(await Case.countDocuments({ eventId: f.event._id }), 1);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(Object.values(localStorage))), /Ghi chú kín kiểm API thật|Đang theo dõi riêng/);
    await page.getByRole('button', { name: 'Mở ca ' + reg.bibNumber, exact: true }).click();
    const conclusion = page.getByRole('form', { name: 'Kết luận ca y tế', exact: true });
    await conclusion.getByRole('combobox', { name: 'Kết luận', exact: true }).selectOption('STOP');
    await conclusion.getByRole('textbox', { name: 'Xử lý và ghi chú kết luận', exact: true }).fill('Xử lý riêng, dừng thi đấu');
    page.once('dialog', dialog => dialog.accept());
    await sent('/medical/cases/' + opened.receipt.caseId + '/close', () => conclusion.getByRole('button', { name: 'Xác nhận bỏ cuộc (DNF) và đóng ca', exact: true }).click(), 200);
    await publicPage.reload();
    await expect(resultRow).toContainText('DNF'); await expect(resultRow).toHaveClass('result-unranked');
    await expect(resultRow).not.toContainText('Xử lý riêng');
    await form.getByRole('textbox', { name: 'Mô tả người chưa rõ BIB', exact: true }).fill('Áo xanh, chưa rõ BIB');
    await form.getByRole('button', { name: 'Đỏ', exact: true }).click();
    await sent('/medical/ambulance', () => form.getByRole('combobox', { name: 'Vấn đề', exact: true }).selectOption('CARDIAC_ARREST'), 201);
    assert.equal(await Report.countDocuments({ eventId: f.event._id }), reportsBeforeMedical + 1);
    assert.equal(await Broadcast.countDocuments({ eventId: f.event._id }), 1);
    await sent('/medical/cases', () => form.getByRole('button', { name: 'Lưu ca y tế', exact: true }).click(), 201);
    assert.equal(await Report.countDocuments({ eventId: f.event._id }), reportsBeforeMedical + 1);
    for (const auth of [who.auth, another.auth]) {
      const alerts = await harness.request(f.path + '/health-alerts', auth); assert.equal(alerts.status, 200); assert.equal(alerts.body.reports.length, alertsBeforeMedical + 1);
    }
    assert.doesNotMatch(JSON.stringify({ reports: await Report.find({ eventId: f.event._id }).lean(), broadcasts: await Broadcast.find({ eventId: f.event._id }).lean() }), /Ghi chú kín|Đang theo dõi riêng|CARDIAC_ARREST|Ngừng tim/);
    await expect.poll(() => Access.countDocuments({ eventId: f.event._id, userId: user.id, caseId: opened.receipt.caseId })).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Xem nhật ký truy cập', exact: true }).click();
    await expect(page.getByText('Nhật ký chỉ ghi tài khoản, thời gian và mã ca.', { exact: true })).toBeVisible();
    await screenshots(page, 'y-te-api-that');
    const ownerPage = await openPage(f.owner); await ownerPage.goto(WEB + `/events/${f.event.slug}/staff/medical`);
    await ownerPage.getByLabel('Số ngày lưu ca', { exact: true }).fill('60');
    await ownerPage.getByRole('button', { name: 'Lưu thời hạn', exact: true }).click();
    await expect(ownerPage.getByText('Tự xóa sau 60 ngày', { exact: false })).toBeVisible();
    if (includeStations) {
      await checkStationAccess([...stationPages, { page, screen: 'medical' }], f);
      const checkpoint = await actor(f, 'CHECKPOINT', { km: 15 }), finishers = [];
      for (let index = 0; index < 5; index++) finishers.push(await ticket(f, { finishResult: { status: 'FINISHED', gunTime: '2:00:00' } }));
      for (const finisher of finishers.slice(0, 4)) {
        const saved = await harness.request(f.path + '/checkpoint/passes', { method: 'POST', ...checkpoint.auth,
          body: { clientId: require('node:crypto').randomUUID(), stationId: String(checkpoint.station._id), bibNumber: finisher.bibNumber, passedAt: new Date().toISOString() } });
        assert.equal(saved.status, 201);
      }
      const missing = finishers[4];
      await ownerPage.goto(WEB + `/events/${f.event.slug}/staff/ops`);
      const dq = ownerPage.getByRole('form', { name: `Xác nhận DQ ${missing.bibNumber}`, exact: true });
      await dq.getByRole('textbox', { name: 'Lý do truất quyền', exact: true }).fill('Chủ giải đã xem xét bằng chứng thiếu trạm');
      ownerPage.once('dialog', dialog => dialog.accept());
      await dq.getByRole('button', { name: 'Xác nhận DQ', exact: true }).click();
      await expect.poll(async () => (await harness.request('/events/' + f.event.slug + '/results')).body.results.find(row => row.bibNumber === missing.bibNumber)?.resultStatus).toBe('DQ');
      await expect(dq).toHaveCount(0);
      await publicPage.goto(WEB + `/events/${f.event.slug}/results?search=${missing.bibNumber}`);
      await expect(publicPage.locator('tbody tr').filter({ hasText: missing.bibNumber })).toContainText('truất quyền');
      await ownerPage.goto(WEB + '/certificate/' + missing._id);
      await expect(ownerPage.getByRole('heading', { name: 'Vé này không có chứng nhận hoàn thành', exact: true })).toBeVisible();
      await expect(ownerPage.getByText('DQ (truất quyền)', { exact: false })).toBeVisible();
      console.log('P30 B · Kiểm soát API thật: 4/5 người về đích có lượt qua, Chủ giải xác nhận DQ, bảng kết quả và chứng nhận phản ánh DQ.');
    }
    assert.deepEqual(errors, [], 'Không có lỗi JavaScript khi xử lý ca Y tế');
    console.log('P30 B · Y tế API thật: tài khoản thật, liên hệ từ vé, ca DNF hiện trên kết quả công khai, CPR báo mọi máy, nhật ký và thời hạn đạt; ảnh sáng/tối 390/1440, kiểm tràn ngang 360/390/768/1440.');
  } finally {
    mongoose.connect = originalConnect;
    try { for (const context of contexts) await context.close(); } finally { await harness.stop(); }
  }
}

// Các thao tác này đi qua API thật, rồi đối chiếu DB; fixture giả phía trên chỉ kiểm các tình huống khó tái tạo.
async function checkStationActions({ f, actor, reg, harness, openPage, root }) {
  const Report = require('../src/backend/models/StationReport');
  const Pass = require('../src/backend/models/CheckpointPass');
  const pages = [];
  async function open(role, screen, km) {
    const who = await actor(f, role, { km });
    if (role === 'VOLUNTEER') {
      who.account.assignment.tasks = ['Giữ lối ra thông thoáng'];
      await who.account.save();
    }
    const page = await openPage({ eventId: String(f.event._id), id: String(who.account._id), loginCode: who.account.loginCode });
    pages.push({ page, screen });
    await page.goto(WEB + `/events/${f.event.slug}/staff`);
    await expect(page).toHaveURL(WEB + `/events/${f.event.slug}/staff/${screen}`);
    return { who, page };
  }
  async function sent(page, suffix, action, status) {
    const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === root + suffix
      && response.request().method() === 'POST' && response.status() !== 429, { timeout: 90000 });
    const [response] = await Promise.all([responsePromise, action()]);
    const url = new URL(response.url()), body = await response.json();
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '5000', 'Thao tác trạm phải gọi API thật cổng 5000');
    assert.equal(response.status(), status, JSON.stringify(body));
    await expect.poll(() => page.evaluate(() => Object.entries(localStorage)
      .filter(([key]) => key.startsWith('rf_race_ops_queue:')).every(([, value]) => JSON.parse(value).length === 0)), { timeout: 90000 }).toBe(true);
    return body;
  }
  const water = await open('WATER_STATION', 'water', 5);
  const waterCard = water.page.getByRole('region', { name: 'Nước', exact: true });
  const supply = await sent(water.page, '/reports', () => waterCard.getByRole('button', { name: 'Hết', exact: true }).click(), 201);
  assert.equal(supply.report.severity, 'HIGH');
  assert.equal(await Report.countDocuments({ eventId: f.event._id, accountId: water.who.account._id, kind: 'SUPPLY', 'payload.item': 'WATER', 'payload.level': 'EMPTY' }), 1);
  await expect(waterCard.getByRole('button', { name: 'Hết', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await screenshots(water.page, 'tiep-nuoc-api-that');

  const checkpoint = await open('CHECKPOINT', 'checkpoint', 15);
  const bib = checkpoint.page.getByLabel('BIB qua trạm', { exact: true });
  await bib.fill(reg.bibNumber);
  const pass = await sent(checkpoint.page, '/checkpoint/passes', () => bib.press('Enter'), 201);
  assert.equal(pass.duplicate, false);
  assert.equal(await Pass.countDocuments({ registrationId: reg._id, stationId: checkpoint.who.station._id }), 1);
  await expect(checkpoint.page.getByRole('progressbar', { name: 'Tiến độ 21K', exact: true })).toHaveAttribute('value', '1');
  await screenshots(checkpoint.page, 'kiem-soat-api-that');

  const marshal = await open('MARSHAL', 'marshal', 7);
  await marshal.page.getByLabel('Vị trí ngắn (tùy chọn)').fill('Km 7 · cổng đông');
  const alert = await sent(marshal.page, '/reports', () => marshal.page.getByRole('button', { name: 'Người chạy ngã hoặc cần y tế', exact: true }).click(), 201);
  assert.equal(alert.report.payload.needsMedical, true);
  assert.equal(await Report.countDocuments({ _id: alert.report._id, accountId: marshal.who.account._id, 'payload.location': 'Km 7 · cổng đông' }), 1);
  await screenshots(marshal.page, 'dieu-phoi-api-that');

  const support = await open('VOLUNTEER', 'support', 0);
  await expect(support.page.getByRole('region', { name: 'Việc được giao', exact: true })).toContainText('Giữ lối ra thông thoáng');
  await support.page.getByLabel('Nội dung sự cố', { exact: true }).fill('Khu gửi đồ cần thêm người');
  const incident = await sent(support.page, '/reports', () => support.page.getByRole('button', { name: 'Gửi sự cố chung', exact: true }).click(), 201);
  assert.equal(await Report.countDocuments({ _id: incident.report._id, accountId: support.who.account._id, kind: 'INCIDENT', 'payload.reason': 'Khu gửi đồ cần thêm người' }), 1);
  await screenshots(support.page, 'ho-tro-api-that');
  const inventory = await harness.request(f.path + '/water', { as: f.owner });
  assert.equal(inventory.status, 200);
  assert.equal(inventory.body.stations.find(row => row._id === String(water.who.station._id)).supplies.WATER.level, 'EMPTY');
  return pages;
}
async function checkStationAccess(pages, f) {
  const screens = {
    water: { denied: 'không có quyền mở trạm Tiếp nước', control: ['heading', 'Giữ đầy từng ly nước'] },
    medical: { denied: 'không có quyền mở màn Y tế', control: ['form', 'Mở ca y tế'] },
    checkpoint: { denied: 'không có quyền mở màn Kiểm soát', control: ['form', 'Ghi BIB qua trạm'] },
    marshal: { denied: 'không có quyền mở màn Điều phối', control: ['region', 'Báo sự cố đường chạy'] },
    support: { denied: 'không có quyền mở màn Hỗ trợ chung', control: ['form', 'Báo sự cố chung'] },
  };
  for (const { page, screen: own } of pages) for (const [screen, rule] of Object.entries(screens)) {
    if (screen === own) continue;
    await page.goto(WEB + `/events/${f.event.slug}/staff/${screen}`);
    await expect(page.getByRole('alert').filter({ hasText: rule.denied })).toBeVisible();
    await expect(page.getByRole(rule.control[0], { name: rule.control[1], exact: true })).toHaveCount(0);
  }
  console.log('P30 B · API thật: mỗi trạm có thao tác lưu DB; đủ 20 lượt mở sai màn bị chặn và ẩn thao tác.');
}

async function main() {
  checkContrast();
  const colors = auditStationColors();
  fs.mkdirSync(SHOTS, { recursive: true });
  fs.writeFileSync(path.join(SHOTS, 'mau-tram.json'), JSON.stringify(colors, null, 2));
  for (const row of colors.contrast) console.log(`${row.role} · ${row.night ? 'tối' : 'sáng'}: nút ${row.button.toFixed(2)}:1; chữ ${row.body.toFixed(2)}:1; phụ ${row.muted.toFixed(2)}:1`);
  for (const row of colors.pairs) console.log(`Machado ${row.kind} · ${row.night ? 'tối' : 'sáng'} · ${row.roles.join('–')}: ${row.first} / ${row.second}; khoảng cách RGB ${row.distance.toFixed(2)}`);
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    if (process.argv.includes('--medical-api')) { await checkMedicalApi(browser); return; }
    await checkWater(browser); await checkMedical(browser); await checkCheckpoint(browser); await checkCheckpointReview(browser); await checkMarshal(browser); await checkHealthReception(browser); await checkSupport(browser); await checkAssignmentInputs(browser); await checkMedicalApi(browser, true);
    console.log('P30 B · Tiếp nước, Y tế, Kiểm soát, Điều phối, Hỗ trợ chung đạt');
  }
  finally { await browser.close(); assert.deepEqual(duplicateKeyErrors, [], 'React không được cảnh báo two children with the same key'); }
}
async function checkHealthReception(browser) {
  for (let machine = 1; machine <= 2; machine++) {
    const context = await browser.newContext(), page = await context.newPage();
    await setup(page, 'MEDICAL');
    await page.addInitScript(() => { sessionStorage.removeItem('rf_staff'); localStorage.setItem('rf_token', 'fixture-medic-token'); });
    await page.route('**/api/staff/events/*/health-alerts*', route => route.fulfill({ json: { reports: [{ _id: ids.report, stationId: ids.station, stationName: 'Trạm nước 2', stationKm: 5, kind: 'URGENT', status: 'OPEN', payload: { needsMedical: true, reason: 'Người chạy cần trợ giúp', location: 'Cổng phía đông' }, occurredAt: new Date().toISOString(), updatedAt: new Date().toISOString() }], hasMore: false, nextSince: new Date().toISOString(), nextId: null } }));
    await page.goto(WEB + '/events/p30-ui/staff');
    const alerts = page.getByRole('region', { name: 'Báo cần Y tế', exact: true });
    await expect(alerts.getByRole('heading', { name: 'Người chạy cần trợ giúp', exact: true })).toBeVisible();
    await expect(alerts.getByText('Trạm nước 2 · km 5 · Cổng phía đông', { exact: true })).toBeVisible();
    await context.close();
  }
}
async function checkSupport(browser) {
  const context = await browser.newContext(), page = await context.newPage(), state = await setup(page, 'VOLUNTEER');
  state.assignment = { tasks: ['Hướng dẫn tới khu gửi đồ', 'Giữ lối ra thông thoáng'] };
  state.broadcasts.push({ _id: ids.broadcast, message: 'Mở cổng phía đông', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), read: false });
  await page.goto(WEB + '/events/p30-ui/staff/support');
  const board = page.getByRole('region', { name: 'Bảng tin điều hành', exact: true }), tasks = page.getByRole('region', { name: 'Việc được giao', exact: true });
  await expect(board.getByText('Mở cổng phía đông')).toBeVisible();
  assert.ok((await board.boundingBox()).y < (await tasks.boundingBox()).y, 'Bảng tin phải ở trên danh sách việc');
  await board.getByRole('button', { name: 'Đã đọc', exact: true }).click();
  await expect(board.getByText('Đã đọc', { exact: true })).toBeVisible();
  await expect(tasks.getByText('Hướng dẫn tới khu gửi đồ')).toBeVisible();
  await expect(tasks.locator('input,textarea,button')).toHaveCount(0);
  await page.getByLabel('Nội dung sự cố', { exact: true }).fill('Khu gửi đồ cần thêm người');
  await page.getByRole('button', { name: 'Gửi sự cố chung', exact: true }).click();
  await expect.poll(() => state.reports.some(row => row.kind === 'INCIDENT' && row.payload.reason === 'Khu gửi đồ cần thêm người')).toBe(true);
  await screenshots(page, 'ho-tro-chung');
  state.assignment.tasks = []; await page.reload();
  await expect(page.getByText('Chưa có việc cụ thể.', { exact: false })).toBeVisible();
  state.role = 'MARSHAL'; await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'không có quyền mở màn Hỗ trợ chung' })).toBeVisible();
  await context.close();
}
async function checkAssignmentInputs(browser) {
  const context = await browser.newContext(), page = await context.newPage(), state = await setup(page, 'EVENT_ADMIN');
  const account = { _id: '1'.repeat(24), id: '1'.repeat(24), employeeName: 'Lan', accountType: 'VOLUNTEER', status: 'ACTIVE', assignment: { stationId: ids.station, locationName: 'Cổng A', tasks: ['Đón khách'] } };
  const application = { _id: '2'.repeat(24), desiredRole: 'VOLUNTEER', status: 'PENDING', applicant: { fullName: 'Bình', email: 'binh@test.local', phone: '0900000000' }, createdAt: new Date().toISOString() };
  const saved = [];
  state.stations[0].kind = 'VOLUNTEER';
  await page.route('**/api/**', async route => {
    const req = route.request(), p = new URL(req.url()).pathname;
    if (p === '/api/banks') return route.fulfill({ json: { banks: [] } });
    if (p.endsWith('/stations')) return route.fulfill({ json: { stations: state.stations } });
    if (p.endsWith('/staff') && p.includes('/admin/')) {
      if (req.method() === 'GET') return route.fulfill({ json: { accounts: [account] } });
      saved.push(req.postDataJSON()); return route.fulfill({ json: { account }, status: 201 });
    }
    if (p.endsWith('/staff/' + account.id)) { saved.push(req.postDataJSON()); return route.fulfill({ json: { account } }); }
    if (p.endsWith('/volunteers')) return route.fulfill({ json: { applications: [application], total: 1, totalPages: 1 } });
    if (p.endsWith('/review')) { saved.push(req.postDataJSON()); return route.fulfill({ json: { application, loginCode: 'FIXTURE' } }); }
    if (p.endsWith('/assignments')) return route.fulfill({ json: { assignments: [account] } });
    if (p.endsWith('/assignments/' + account.id + '/tasks')) {
      saved.push(req.postDataJSON()); return route.fulfill({ json: { assignment: account } });
    }
    return route.fallback();
  });
  await page.goto(WEB + `/organizer/events/${ids.event}`);
  await page.getByRole('button', { name: 'Nhân sự', exact: true }).click();
  await page.getByRole('button', { name: 'Sửa phân công', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Việc được giao (mỗi dòng một việc)')).toHaveValue('Đón khách');
  await expect(dialog.getByRole('textbox', { name: 'Việc được giao (mỗi dòng một việc)', exact: true })).toHaveAccessibleName('Việc được giao (mỗi dòng một việc)');
  await dialog.getByLabel('Việc được giao (mỗi dòng một việc)').fill('Hướng dẫn gửi đồ\nGiữ lối đi');
  await dialog.getByRole('button', { name: 'Lưu phân công', exact: true }).click();
  await expect(dialog).toHaveCount(0); assert.deepEqual(saved.at(-1).tasks, ['Hướng dẫn gửi đồ', 'Giữ lối đi']);
  await page.getByRole('button', { name: 'Thêm nhân sự', exact: true }).click();
  await dialog.getByLabel('Họ tên nhân sự').fill('Minh');
  await dialog.getByRole('combobox', { name: 'Vai trò', exact: true }).selectOption('VOLUNTEER');
  await dialog.getByRole('combobox', { name: 'Trạm được phân công', exact: true }).selectOption(ids.station);
  await dialog.getByLabel('Việc được giao (mỗi dòng một việc)').fill(Array(21).fill('Việc').join('\n'));
  assert.equal(await dialog.getByLabel('Việc được giao (mỗi dòng một việc)').evaluate(node => node.checkValidity()), false);
  await dialog.getByLabel('Việc được giao (mỗi dòng một việc)').fill('Đón khách mới');
  await dialog.getByRole('button', { name: 'Tạo phân công', exact: true }).click();
  await expect(dialog).toHaveCount(0); assert.deepEqual(saved.at(-1).tasks, ['Đón khách mới']);
  await page.getByRole('button', { name: 'Tình nguyện viên', exact: true }).click();
  await page.getByRole('button', { name: 'Duyệt đơn', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Trạm được phân công', exact: true }).selectOption(ids.station);
  await dialog.getByLabel('Việc được giao (mỗi dòng một việc)').fill('Trực cổng A');
  await dialog.getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(dialog).toHaveCount(0); assert.deepEqual(saved.at(-1).tasks, ['Trực cổng A']);
  state.role = 'STAFF_MANAGER'; await page.goto(WEB + '/events/p30-ui/staff');
  const form = page.getByRole('form', { name: 'Giao việc cho Lan' });
  await form.getByLabel('Việc được giao (mỗi dòng một việc)').fill('Thu dọn sau giải');
  await form.getByRole('button', { name: 'Lưu việc được giao', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Đã lưu việc được giao'); assert.deepEqual(saved.at(-1).tasks, ['Thu dọn sau giải']);
  for (const night of [false, true]) {
    if (await page.locator('[data-station]').getAttribute('data-night') !== String(night)) await page.getByRole('button', { name: night ? 'Chế độ tối' : 'Chế độ sáng', exact: true }).click();
    const badge = page.locator('[data-station] .ticket-status').first();
    await expect(badge).toBeVisible();
    const colors = await badge.evaluate(node => {
      const style = getComputedStyle(node), hex = color => '#' + color.match(/\d+/g).slice(0, 3).map(n => Number(n).toString(16).padStart(2, '0')).join('');
      return { fg: hex(style.color), bg: hex(style.backgroundColor) };
    });
    assert.ok(contrast(colors.fg, colors.bg) >= 7, `Nhãn trạng thái trong staff ${night ? 'tối' : 'sáng'} phải đạt 7:1`);
  }
  await screenshots(page, 'giao-viec-nhan-su');
  await context.close();
}
async function checkMarshal(browser) {
  const context = await browser.newContext(), page = await context.newPage(), state = await setup(page, 'MARSHAL');
  await page.goto(WEB + '/events/p30-ui/staff/marshal');
  await page.getByLabel('Vị trí ngắn (tùy chọn)').fill('Km 7 · cổng đông');
  await page.getByRole('textbox', { name: 'Ghi chú quan sát (tùy chọn)', exact: true }).fill('tiền sử động kinh');
  await expect(page.getByText('Ghi vị trí và tình trạng nhìn thấy. Không ghi bệnh sử.', { exact: true })).toBeVisible();
  const medical = page.getByRole('button', { name: 'Người chạy ngã hoặc cần y tế', exact: true });
  assert.ok((await medical.boundingBox()).height >= 64, 'Nút điều phối phải cao ít nhất 64px');
  await medical.click();
  await expect.poll(() => state.reports.length).toBe(1);
  await expect(page.getByRole('textbox', { name: 'Ghi chú quan sát (tùy chọn)', exact: true })).toHaveValue('');
  const receipt = page.getByRole('complementary', { name: 'Báo cáo vừa gửi', exact: true });
  await expect(receipt).toContainText('Người chạy ngã hoặc cần y tế'); await expect(receipt).toContainText('Km 7 · cổng đông');
  await expect(page.locator('body')).not.toContainText('tiền sử động kinh');
  await expect.poll(() => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([key]) => key.startsWith('rf_race_ops_queue:'))).includes('tiền sử động kinh'))).toBe(false);
  assert.equal(state.reports[0].payload.needsMedical, true); assert.equal(state.reports[0].payload.location, 'Km 7 · cổng đông');
  for (const label of ['Xe hoặc vật cản vào đường chạy', 'Biển chỉ dẫn hỏng hoặc lạc hướng', 'Đám đông chắn đường', 'Sự cố khác']) await page.getByRole('button', { name: label, exact: true }).click();
  await expect.poll(() => state.reports.length).toBe(5);
  await screenshots(page, 'dieu-phoi');
  state.role = 'WATER_STATION'; await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: 'không có quyền mở màn Điều phối' })).toBeVisible();
  await context.close();
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
