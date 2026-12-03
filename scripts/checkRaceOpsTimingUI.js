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
    if (suffix === '/session') return reply({ event: { _id: ids.event, name: 'Ngày đua RunFurther', status: state.closed ? 'COMPLETED' : 'REGISTRATION_CLOSED' }, operational: !state.closed,
      staff: { id: ids.account, employeeName: 'Người trực kiểm thử', accountType: role, assignment: { locationName: 'Vạch đích', km: 21 } },
      raceOps: { canEditFinish: ['TIMING', 'EVENT_ADMIN'].includes(role), canStart: !state.closed && ['TIMING', 'EVENT_ADMIN'].includes(role), canReadBroadcasts: true, canCreateReport: role === 'TIMING' && !state.closed } });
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
      } else {
        if (Date.now() - Date.parse(log.receivedAt) > 60000) return conflict('UNDO_EXPIRED', log);
        log.undoneAt = at();
        const previous = state.logs.find(row => row._id === log.previousId);
        if (previous) { previous.supersededBy = null; previous.revision++; previous.updatedAt = at(); }
      }
      log.revision++; log.updatedAt = at(); log.history.push({ action: suffix.endsWith('/undo') ? 'UNDO' : 'ASSIGN_BIB', at: at(), before, after: { bibNumber: log.bibNumber, undoneAt: log.undoneAt } }); result = { finishLog: log };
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
    await expect(page.getByRole('status').filter({ hasText: /^Đã lưu trên máy, chờ gửi$/ })).toBeVisible();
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
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
