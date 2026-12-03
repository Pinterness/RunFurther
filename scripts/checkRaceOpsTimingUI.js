// Kiểm khung chung và nghiệp vụ vạch đích bằng hợp đồng API; API thật đã có test riêng.
const { chromium, expect, assert, WEB, ids, fixture, screenshots, contrast, checkContrast } = require('./checkRaceOpsUIHelpers.cjs');
function checkTimingContrast() {
  for (const [name, fg, bg, min] of [['Nút Tính giờ', '#111111', '#FFD000', 7], ['Đồng hồ', '#FFD000', '#121212', 4.5], ['Nội dung Tính giờ', '#F5F6F2', '#121212', 4.5], ['Chữ phụ Tính giờ', '#C1C8BD', '#121212', 4.5]]) {
    const ratio = contrast(fg, bg); assert.ok(ratio >= min, name); console.log(`${name}: ${ratio.toFixed(2)}:1`);
  }
}
function timingState() {
  const old = new Date(Date.now() - 3600000).toISOString();
  const gun = { _id: '1'.repeat(24), categoryId: ids.category, wave: '', startedAt: old, revision: 1, locked: true, history: [{ revision: 1, startedAt: old, accountId: ids.account }] };
  return { guns: [gun], logs: Array.from({ length: 205 }, (_, i) => ({ _id: (i + 1).toString(16).padStart(24, '0'), eventId: ids.event, accountId: ids.account, categoryId: ids.category, wave: 'B', seq: i + 1, bibNumber: i ? `21K-${i}` : null, revision: 1, gunTime: '0:30:00', gunTimeSec: 1800, tappedAt: old, receivedAt: old, updatedAt: old, undoneAt: null, supersededBy: null, history: [] })), commands: [], receipts: new Map(), lost: false, closed: false, pages: 0 };
}
async function timingFixture(page, state, role = 'TIMING') {
  const shellState = await fixture(page, role);
  await page.route('**/api/staff/events/**', async route => {
    const req = route.request(), url = new URL(req.url()), suffix = url.pathname.split(ids.event)[1];
    const reply = (json, status = 200) => route.fulfill({ json, status, headers: { Date: new Date().toUTCString(), 'Retry-After': '2' } });
    const at = () => new Date().toISOString();
    if (suffix === '/session') {
      state.sessionReads = (state.sessionReads || 0) + 1;
      if (state.sessionFailure === 'network') return route.abort('failed');
      if (state.sessionFailure) return reply({ message: 'Chưa kiểm tra được phiên trực' }, state.sessionFailure);
      return reply({ event: { _id: ids.event, name: 'Ngày đua RunFurther', status: state.closed ? 'COMPLETED' : 'REGISTRATION_CLOSED' }, operational: !state.closed,
      staff: { id: ids.account, employeeName: 'Người trực kiểm thử', accountType: role, assignment: { locationName: 'Vạch đích', km: 21 } },
      raceOps: { canEditFinish: ['TIMING', 'EVENT_ADMIN'].includes(role), canStart: !state.closed && ['TIMING', 'EVENT_ADMIN'].includes(role), canReadBroadcasts: true, canCreateReport: role === 'TIMING' && !state.closed } });
    }
    if (suffix === '/race-ops/stats') {
      const active = state.logs.filter(row => !row.undoneAt && !row.supersededBy), finished = active.filter(row => row.bibNumber).length;
      const wave = { wave: 'B', checkedIn: 300, started: 300, finished, dnf: 0, dnfPending: 0, onCourse: 300 - finished };
      return reply({ asOf: at(), estimated: true, startedBasis: 'CHECKED_IN_WITH_START_GUN', categories: [{ categoryId: ids.category, name: '21K', distance: 21, ...wave, waves: [wave] }], unassignedFinishCount: active.filter(row => !row.bibNumber).length });
    }
    if (req.method() === 'GET' && suffix === '/start') return reply({ startGuns: state.guns });
    if (req.method() === 'GET' && suffix === '/finish') {
      state.pages++;
      const since = url.searchParams.get('since'), afterId = url.searchParams.get('afterId');
      const sorted = [...state.logs].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a._id.localeCompare(b._id));
      const rows = sorted.filter(row => !since || row.updatedAt > since || (row.updatedAt === since && (!afterId || row._id > afterId)));
      const batch = rows.slice(0, 200), hasMore = rows.length > 200, last = batch.at(-1);
      return reply({ finishLogs: batch, hasMore, nextSince: hasMore ? last.updatedAt : at(), nextId: hasMore ? last._id : null });
    }
    if (req.method() !== 'POST' || !/^\/(start|finish)(\/|$)/.test(suffix)) return route.fallback();
    const body = req.postDataJSON(); state.commands.push({ path: suffix, body }); assert.match(body.clientId, /^[a-f\d-]{36}$/);
    if (state.receipts.has(body.clientId)) return reply(state.receipts.get(body.clientId));
    const conflict = (code, row) => reply({ message: 'Dữ liệu đã thay đổi, cần đối chiếu.', code, details: { finishLogId: row?._id ?? null, revision: row?.revision ?? null, finishResult: row ? { status: 'FINISHED', gunTime: row.gunTime } : null } }, 409);
    let result;
    if (suffix === '/start') {
      const existing = state.guns.find(row => row.categoryId === body.categoryId && row.wave === body.wave);
      if (state.logs.some(row => row.categoryId === body.categoryId && row.wave === body.wave) || existing?.locked) return conflict('START_LOCKED');
      if (existing && !body.confirm) return conflict('START_CONFIRM_REQUIRED');
      const gun = existing || { _id: '2'.repeat(24), categoryId: body.categoryId, wave: body.wave, revision: 0, history: [], locked: false };
      gun.startedAt = body.startedAt; gun.revision++; gun.history.push({ revision: gun.revision, startedAt: body.startedAt, accountId: ids.account });
      if (!existing) state.guns.push(gun); result = { startGun: gun };
    } else if (suffix === '/finish') {
      const previous = state.logs.find(row => row.bibNumber === body.bibNumber && body.bibNumber && !row.undoneAt && !row.supersededBy);
      if (previous && !body.overwrite) return conflict('FINISH_EXISTS', previous);
      if (body.overwrite && (!previous || previous._id !== body.expectedFinishLogId)) return conflict('FINISH_CHANGED', previous);
      const seq = state.logs.length + 1;
      const log = { _id: seq.toString(16).padStart(24, '0'), eventId: ids.event, accountId: ids.account, categoryId: previous?.categoryId || body.categoryId || ids.category, wave: previous?.wave || body.wave || 'B', seq, bibNumber: body.bibNumber, tappedAt: body.tappedAt, receivedAt: at(), updatedAt: at(), revision: 1, gunTime: '1:00:00', history: [{ action: body.overwrite ? 'OVERWRITE' : 'FINISH', at: at(), before: previous ? { bibNumber: previous.bibNumber } : null, after: { bibNumber: body.bibNumber }, reason: body.reason }], previousId: previous?._id, cutOffExceeded: true };
      if (previous) { previous.supersededBy = log._id; previous.revision++; previous.updatedAt = at(); previous.history.push({ action: 'SUPERSEDE', at: at(), after: { supersededBy: log._id } }); }
      state.logs.push(log);
      const gun = state.guns.find(row => row.wave === log.wave) || state.guns[0]; gun.locked = true;
      result = { finishLog: log };
    } else {
      const log = state.logs.find(row => suffix.includes(row._id));
      if (!log || log.revision !== body.expectedRevision || log.undoneAt || log.supersededBy) return conflict('FINISH_CHANGED', log);
      const before = { bibNumber: log.bibNumber };
      if (suffix.endsWith('/assign-bib')) {
        if (log.bibNumber) return conflict('FINISH_ALREADY_ASSIGNED', log);
        log.bibNumber = body.bibNumber;
      } else if (suffix.endsWith('/unassign-bib')) {
        assert.ok(typeof body.reason === 'string' && body.reason.trim().length > 0 && body.reason.length <= 500);
        if (!log.bibNumber) return conflict('FINISH_NOT_ASSIGNED', log);
        log.bibNumber = null; log.registrationId = null; log.registration = null;
      } else {
        if (Date.now() - Date.parse(log.receivedAt) > 60000) return conflict('UNDO_EXPIRED', log);
        log.undoneAt = at();
        const previous = state.logs.find(row => row._id === log.previousId);
        if (previous) { previous.supersededBy = null; previous.revision++; previous.updatedAt = at(); }
      }
      log.revision++; log.updatedAt = at(); log.history.push({ action: suffix.endsWith('/undo') ? 'UNDO' : suffix.endsWith('/unassign-bib') ? 'unassign' : 'ASSIGN_BIB', at: at(), before, after: { bibNumber: log.bibNumber, undoneAt: log.undoneAt }, reason: body.reason }); result = { finishLog: log };
    }
    // Chụp biên nhận để lần sửa sau không thay đổi phản hồi replay đã lưu.
    state.receipts.set(body.clientId, JSON.parse(JSON.stringify(result)));
    if (state.lost) { state.lost = false; return route.abort('failed'); }
    return reply(result);
  });
  return shellState;
}
async function checkTiming(browser) {
  const context = await browser.newContext(), otherContext = await browser.newContext();
  const page = await context.newPage(), other = await otherContext.newPage(), state = timingState(), errors = [];
  for (const p of [page, other]) { p.on('pageerror', e => errors.push(e.message)); await timingFixture(p, state); }
  try {
    await page.goto(WEB + '/events/p30-ui/staff/timing');
    await expect(page.locator('[data-finish-seq]')).toHaveCount(20);
    await expect(page.locator('[data-finish-seq="205"]')).toBeVisible();
    assert.ok(state.pages >= 2, 'Phải tải hết cursor');
    await expect(page.locator('[data-finish-seq="1"]')).toHaveCount(0);
    await page.getByLabel('Đợt xuất phát (để trống: cả cự ly)').fill('B');
    await page.getByLabel('Chế độ vạch đích').selectOption('bib');
    await expect(page.getByLabel('Số thứ tự cần gán')).toHaveValue(state.logs[0]._id);
    await page.getByLabel('BIB về đích').fill('21K-1001'); await page.getByLabel('BIB về đích').press('Enter');
    await expect.poll(() => state.logs[0].bibNumber).toBe('21K-1001');
    assert.equal(state.commands.at(-1).body.expectedRevision, 1);
    await expect(page.getByText(/hai máy đang lệch số lượng/)).toBeVisible();
    await page.getByLabel('Chế độ vạch đích').selectOption('tap');
    await page.getByRole('button', { name: 'Về · ghi giờ chưa rõ BIB', exact: true }).click();
    await expect(page.locator('[data-finish-seq="206"]')).toBeVisible();
    await other.goto(WEB + '/events/p30-ui/staff/timing');
    await other.getByLabel('Đợt xuất phát (để trống: cả cự ly)').fill('B');
    for (const p of [page, other]) { await p.getByLabel('Chế độ vạch đích').selectOption('bib'); await expect(p.getByLabel('Số thứ tự cần gán')).toHaveValue(state.logs.at(-1)._id); }
    await other.getByLabel('BIB về đích').fill('21K-2002');
    await page.getByLabel('BIB về đích').fill('21K-2001'); await page.getByLabel('BIB về đích').press('Enter');
    await expect.poll(() => state.logs.at(-1).bibNumber).toBe('21K-2001');
    await other.getByLabel('BIB về đích').press('Enter');
    const key = `rf_race_ops_queue:v1:${ids.event}:${ids.account}`;
    await expect.poll(() => other.evaluate(key => JSON.parse(localStorage.getItem(key))[0]?.error?.code, key)).toBe('FINISH_CHANGED');
    await other.getByText('Kiểm tra 1 mục chờ gửi', { exact: true }).click();
    await expect(other.getByText(/Không tự xác nhận hoặc ghi đè/)).toBeVisible();
    other.once('dialog', d => d.accept()); await other.getByRole('button', { name: 'Bỏ mục chờ gửi' }).click();
    await page.getByRole('button', { name: 'Hoàn tác #206', exact: true }).click();
    await expect(page.locator('[data-finish-seq="206"]')).toContainText('Đã hoàn tác');
    await page.getByLabel('Chế độ vạch đích').selectOption('tap');
    await context.setOffline(true);
    const before = Date.now(); await page.getByRole('button', { name: 'Về · ghi giờ chưa rõ BIB', exact: true }).click();
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key))[0], key);
    assert.ok(Math.abs(Date.parse(saved.body.tappedAt) - before) < 3000);
    state.lost = true; await context.setOffline(false);
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, key)).toBe(0);
    const replays = state.commands.filter(row => row.body.clientId === saved.clientId);
    assert.equal(replays.length, 2); assert.deepEqual(replays[0], replays[1]); assert.equal(state.logs.length, 207);
    await page.getByRole('button', { name: 'Sửa giờ #205', exact: true }).click();
    await page.getByLabel('Lý do sửa giờ').fill('Đối chiếu sổ vạch đích');
    page.once('dialog', d => d.accept()); await page.getByRole('button', { name: 'Xác nhận ghi đè', exact: true }).click();
    await expect(page.locator('[data-finish-seq="208"]')).toBeVisible();
    assert.equal(state.commands.at(-1).body.expectedFinishLogId, state.logs[204]._id);
    await page.getByText('Lịch sử #208 · Phiên bản 1', { exact: true }).click();
    await expect(page.locator('[data-finish-seq="208"]')).toContainText('Đối chiếu sổ vạch đích');
    await page.getByRole('button', { name: 'Hoàn tác #208', exact: true }).click();
    await expect.poll(() => state.logs[204].supersededBy).toBe(null);
    await page.getByLabel('Chế độ vạch đích').selectOption('single');
    await page.getByLabel('BIB về đích').fill('21K-204'); await page.getByLabel('BIB về đích').press('Enter');
    await expect(page.getByRole('region', { name: 'Đối chiếu BIB đã có kết quả' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Đối chiếu BIB đã có kết quả' })).toContainText('0:30:00');
    await page.getByRole('button', { name: 'Đối chiếu và ghi đè' }).click();
    await page.getByLabel('Lý do sửa giờ').fill('Hai máy cùng ghi BIB, đã đối chiếu');
    page.once('dialog', d => d.accept()); await page.getByRole('button', { name: 'Xác nhận ghi đè', exact: true }).click();
    await expect(page.locator('[data-finish-seq="209"]')).toBeVisible();
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, key)).toBe(0);
    await page.getByLabel('Đợt xuất phát (để trống: cả cự ly)').fill('C');
    await page.getByRole('button', { name: 'Xuất phát', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Bấm lại súng', exact: true })).toBeEnabled();
    page.once('dialog', d => d.accept()); await page.getByRole('button', { name: 'Bấm lại súng', exact: true }).click();
    await expect.poll(() => state.guns.find(row => row.wave === 'C').revision).toBe(2);
    await page.getByRole('button', { name: 'Về đích chưa rõ BIB', exact: true }).click();
    await expect(page.locator('[data-finish-seq="210"]')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bấm lại súng', exact: true })).toBeDisabled();
    await expect(page.getByLabel('BIB về đích')).toHaveAttribute('inputmode', 'numeric');
    assert.ok(await page.getByRole('button', { name: 'Về đích chưa rõ BIB', exact: true }).evaluate(el => el.getBoundingClientRect().height >= 64));
    await screenshots(page, 'task-8');
    state.closed = true; await page.reload();
    await expect(page.getByRole('button', { name: 'Về đích chưa rõ BIB', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Sửa giờ #209', exact: true })).toBeEnabled();
    const ownerContext = await browser.newContext(), owner = await ownerContext.newPage();
    await timingFixture(owner, state, 'EVENT_ADMIN'); await owner.goto(WEB + '/events/p30-ui/staff/timing');
    await expect(owner.locator('[data-station="TIMING"]')).toBeVisible();
    await ownerContext.close(); assert.deepEqual(errors, []);
    console.log('PASS: Task 8 · hết cursor/20 dòng, hai máy ghép seq/revision, xung đột giữ mục, offline replay, hoàn tác, ghi đè/lịch sử, súng theo đợt/khóa, 72 giờ, bàn phím số, nút 64px, tương phản và ảnh sáng/tối 390/1440.');
  } finally { await context.close(); await otherContext.close(); }
}
async function checkCorrections(browser) {
  const context = await browser.newContext(), page = await context.newPage(), timing = timingState();
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const shell = await timingFixture(page, timing);
  const key = `rf_race_ops_queue:v1:${ids.event}:${ids.account}`;
  try {
    await page.goto(WEB + '/events/p30-ui/staff/timing');
    await expect(page.getByLabel('BIB về đích')).toBeVisible();
    await page.getByLabel('BIB về đích').fill('21K-DANG-NHAP');
    for (const failure of ['network', 503, 429]) {
      const reads = timing.sessionReads;
      timing.sessionFailure = failure;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect.poll(() => timing.sessionReads).toBeGreaterThan(reads);
      await expect(page.getByRole('alert').filter({ hasText: 'Chưa kiểm tra lại được phiên trực' })).toBeVisible();
      await expect(page.getByLabel('BIB về đích')).toHaveValue('21K-DANG-NHAP');
    }
    timing.sessionFailure = null;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('alert').filter({ hasText: 'Chưa kiểm tra lại được phiên trực' })).toHaveCount(0);
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      const box = await page.getByRole('link', { name: 'RunFurther · Nhân sự', exact: true }).boundingBox();
      assert.ok(box.height >= 44 && box.width >= 44, `F11 · vùng bấm ở ${width}px`);
    }
    for (const name of ['Báo khẩn', 'Người chạy bỏ cuộc', 'Xe chốt cuối đã qua']) {
      const opener = page.getByRole('button', { name, exact: true });
      await opener.click();
      await page.getByRole('button', { name: 'Hủy', exact: true }).click();
      await expect(opener).toBeFocused();
    }
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }));
    const notice = page.locator('[role="status"][aria-atomic="true"]');
    await page.evaluate(() => {
      window.savedNotices = [];
      new MutationObserver(() => window.savedNotices.push(document.querySelector('[role="status"][aria-atomic="true"]').textContent))
        .observe(document.querySelector('[role="status"][aria-atomic="true"]'), { childList: true, subtree: true, characterData: true });
    });
    await page.clock.install();
    for (const count of [1, 2]) {
      const opener = page.getByRole('button', { name: 'Báo khẩn', exact: true });
      await opener.click(); await page.getByLabel('Lý do', { exact: true }).fill(`Cần trợ giúp ${count}`);
      await page.getByRole('button', { name: 'Lưu báo cáo', exact: true }).click();
      await expect(notice).toHaveText(`Đã lưu trên máy, chờ gửi (${count} mục)`);
      await expect(opener).toBeFocused();
    }
    await page.clock.fastForward(3000);
    assert.deepEqual(await page.evaluate(() => window.savedNotices), ['Đã lưu trên máy, chờ gửi (1 mục)', 'Đã lưu trên máy, chờ gửi (2 mục)']);
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    for (const row of saved) assert.ok(Number.isFinite(Date.parse(row.body.occurredAt)));
    await page.evaluate(() => { Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true }); window.dispatchEvent(new Event('online')); });
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, key)).toBe(0);
    shell.failStatus = 409;
    await page.getByRole('button', { name: 'Người chạy bỏ cuộc', exact: true }).click();
    await page.getByLabel('BIB (bắt buộc)', { exact: true }).fill('21K-001');
    await page.getByLabel('Lý do', { exact: true }).fill('Chờ đối chiếu');
    await page.getByRole('button', { name: 'Lưu báo cáo', exact: true }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Có 1 mục lỗi cần xử lý. Các mục khác vẫn tiếp tục gửi.' })).toBeVisible();
    assert.equal(await page.locator('details').filter({ has: page.getByText('Kiểm tra 1 mục chờ gửi', { exact: true }) }).getAttribute('open'), null);
    shell.failStatus = 0;
    await page.getByRole('button', { name: 'Báo khẩn', exact: true }).click();
    await page.getByLabel('Lý do', { exact: true }).fill('Báo khẩn sau mục lỗi');
    await page.getByRole('button', { name: 'Lưu báo cáo', exact: true }).click();
    await expect.poll(() => shell.reports.length).toBe(3);
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, key)).toBe(1);
    await page.getByRole('button', { name: 'Mở chi tiết', exact: true }).click();
    await expect(page.getByText('Kiểm tra 1 mục chờ gửi', { exact: true })).toBeFocused();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Bỏ mục chờ gửi', exact: true }).click();
    let releaseReport, sendingReport;
    const reportGate = new Promise(resolve => { releaseReport = resolve; });
    const intercepted = new Promise(resolve => { sendingReport = resolve; });
    const pauseReport = async route => { sendingReport(); await reportGate; await route.fallback(); };
    await page.route('**/api/staff/events/**/reports', pauseReport);
    await page.getByRole('button', { name: 'Báo khẩn', exact: true }).click();
    await page.getByLabel('Lý do', { exact: true }).fill('Kiểm trạng thái đang gửi');
    await page.getByRole('button', { name: 'Lưu báo cáo', exact: true }).click();
    await intercepted;
    const queueDetails = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^Kiểm tra \d+ mục chờ gửi$/ }) });
    await queueDetails.locator('summary').click();
    await expect(queueDetails).toContainText('Đang gửi');
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }));
    await page.getByRole('button', { name: 'Báo khẩn', exact: true }).click();
    await page.getByLabel('Lý do', { exact: true }).fill('Kiểm trạng thái chờ gửi');
    await page.getByRole('button', { name: 'Lưu báo cáo', exact: true }).click();
    await expect(queueDetails.locator('li').first()).toContainText('Đang gửi');
    await expect(queueDetails.locator('li').last()).toContainText('Chờ gửi');
    await page.unroute('**/api/staff/events/**/reports', pauseReport); releaseReport();
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, key)).toBe(0);
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true }));
    const undo = page.getByRole('button', { name: 'Hoàn tác #205', exact: true });
    await expect(undo).toBeDisabled();
    await expect(undo).toHaveAccessibleDescription('Đã quá 60 giây nên không hoàn tác được. Dùng Sửa giờ hoặc Gỡ BIB.');
    await page.getByRole('button', { name: 'Sửa giờ #205', exact: true }).click();
    await page.getByLabel('Giờ về đích (giờ Việt Nam)', { exact: true }).fill('2026-12-03T08:09:10');
    await page.getByLabel('Lý do sửa giờ').fill('Đối chiếu giờ Việt Nam');
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Xác nhận ghi đè', exact: true }).click();
    await expect.poll(() => timing.logs.length).toBe(206);
    assert.equal(timing.commands.at(-1).body.tappedAt, '2026-12-03T01:09:10.000Z');
    await page.getByRole('button', { name: 'Gỡ BIB #204', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Xác nhận gỡ BIB', exact: true })).toBeDisabled();
    await page.getByLabel('Lý do gỡ BIB', { exact: true }).fill('Đọc nhầm BIB quá 60 giây');
    timing.lost = true;
    await page.getByRole('button', { name: 'Xác nhận gỡ BIB', exact: true }).click();
    await page.clock.fastForward(3000);
    await expect(page.getByRole('button', { name: 'Gán BIB #204', exact: true })).toBeVisible();
    const unassign = timing.commands.filter(row => row.path.endsWith('/unassign-bib'));
    assert.equal(unassign.length, 2); assert.deepEqual(unassign[0], unassign[1]);
    await page.getByRole('button', { name: 'Gán BIB #204', exact: true }).click();
    await page.getByLabel('BIB về đích').fill('21K-DUNG');
    await page.getByLabel('BIB về đích').press('Enter');
    await expect.poll(() => timing.logs[203].bibNumber).toBe('21K-DUNG');
    await screenshots(page, 'sua-hoi-dong', '.codex-scratch/p30-a');
    for (const status of [401, 403, 404]) {
      timing.sessionFailure = status;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(page.getByLabel('BIB về đích')).toHaveCount(0);
      timing.sessionFailure = null;
      await page.evaluate(({ eventId }) => sessionStorage.setItem('rf_staff', JSON.stringify({ eventId, loginCode: 'FIXTURE' })), { eventId: ids.event });
      await page.reload(); await expect(page.getByLabel('BIB về đích')).toBeVisible();
    }
    await page.evaluate(() => localStorage.setItem('rf_token', 'tai-khoan-site'));
    await page.getByRole('button', { name: 'Thoát cổng nhân sự', exact: true }).click();
    await expect(page).toHaveURL(/staff-login/);
    assert.equal(await page.evaluate(() => localStorage.getItem('rf_token')), 'tai-khoan-site', 'F3 · phiên PIN giữ đăng nhập site');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
  const ownerContext = await browser.newContext(), owner = await ownerContext.newPage();
  try {
    const ownerTiming = timingState();
    await timingFixture(owner, ownerTiming, 'EVENT_ADMIN');
    await owner.goto(WEB + '/events/p30-ui/staff/timing');
    await expect(owner.getByLabel('BIB về đích')).toBeVisible();
    await owner.evaluate(() => localStorage.setItem('rf_user', JSON.stringify({ fullName: 'Chủ giải' })));
    owner.once('dialog', async dialog => { assert.equal(dialog.message(), 'Thoát sẽ đăng xuất tài khoản RunFurther trên máy này và xóa hàng đợi.'); await dialog.dismiss(); });
    await owner.getByRole('button', { name: 'Thoát cổng nhân sự', exact: true }).click();
    assert.ok(await owner.evaluate(() => localStorage.getItem('rf_token')));
    ownerTiming.sessionFailure = 403;
    await owner.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(owner.getByLabel('BIB về đích')).toHaveCount(0);
    owner.once('dialog', dialog => dialog.accept());
    await owner.getByRole('button', { name: 'Thoát cổng nhân sự', exact: true }).click();
    await expect(owner).toHaveURL(/staff-login/);
    assert.equal(await owner.evaluate(() => localStorage.getItem('rf_token')), null);
    assert.equal(await owner.evaluate(() => localStorage.getItem('rf_user')), null);
  } finally { await ownerContext.close(); }
  console.log('PASS: F1–F3, F4 gửi giờ bấm, F6–F11 · phiên, hàng đợi, đăng xuất, gỡ/gán BIB, giờ Việt Nam, focus, thông báo từng lần lưu, mô tả hoàn tác, vùng bấm và ảnh 390/1440.');
}
async function main() {
  checkContrast(); checkTimingContrast(); if (process.argv.includes('--contrast')) return;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext(); const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    const state = await timingFixture(page, timingState());
    await page.goto(WEB + '/events/p30-ui/staff');
    // TIMING được chuyển thẳng sang /timing; phải chờ trang mới tải xong JS/CSS rồi mới tắt mạng,
    // nếu không file CSS đang tải dở sẽ hỏng và Next báo lỗi trang không liên quan tới hàng đợi.
    await expect(page).toHaveURL(/\/staff\/timing$/);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: 'Báo khẩn', exact: true })).toBeEnabled();
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Báo khẩn', exact: true }).click();
    await page.getByLabel('Lý do', { exact: true }).fill('Người chạy cần trợ giúp');
    await page.getByRole('button', { name: 'Lưu báo cáo', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Đã lưu trên máy, chờ gửi \(\d+ mục\)$/ })).toBeVisible();
    const key = `rf_race_ops_queue:v1:${ids.event}:${ids.account}`;
    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
    assert.equal(saved.length, 1); assert.equal(state.commands.length, 0);
    state.lost = true; await context.setOffline(false);
    await expect.poll(() => state.reports.length).toBe(1);
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, key)).toBe(0);
    assert.equal(state.reports.length, 1); assert.equal(state.commands[0].body.clientId, saved[0].clientId);
    assert.deepEqual(state.commands[0].body, state.commands[1].body);
    await expect(page.getByRole('status').filter({ hasText: /^Đã gửi$/ })).toBeVisible();
    state.failStatus = 409;
    await page.getByRole('button', { name: 'Người chạy bỏ cuộc', exact: true }).click();
    await page.getByLabel('BIB (bắt buộc)', { exact: true }).fill('21K-0001');
    await page.getByLabel('Lý do', { exact: true }).fill('Tự bỏ');
    await page.getByRole('button', { name: 'Lưu báo cáo', exact: true }).click();
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key))[0]?.state, key)).toBe('blocked');
    await page.getByText('Kiểm tra 1 mục chờ gửi', { exact: true }).click();
    await expect(page.getByText(/Không tự xác nhận hoặc ghi đè/)).toBeVisible();
    page.once('dialog', dialog => dialog.dismiss());
    await page.getByRole('button', { name: 'Thoát cổng nhân sự' }).click();
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, key), 1);
    await screenshots(page, 'task-7');
    page.once('dialog', dialog => dialog.accept()); await page.getByRole('button', { name: 'Thoát cổng nhân sự' }).click();
    await expect(page).toHaveURL(/staff-login/);
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, key), 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('rf_staff')), null);
    assert.deepEqual(errors, []);
    console.log('PASS: Task 7 · mất mạng, mất phản hồi gửi lại đúng UUID, 409 giữ mục, logout hỏi và xóa, sáng/tối 360/390/768/1440.');
    await context.close();
    await checkTiming(browser);
    await checkCorrections(browser);
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
