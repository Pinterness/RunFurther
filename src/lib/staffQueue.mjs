const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[1-5][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const allowedPath = /^\/(reports(?:\/[a-f\d]{24}\/(?:ack|close|confirm-dnf))?|broadcasts(?:\/[a-f\d]{24}\/read)?|start|finish(?:\/[a-f\d]{24}\/(?:assign-bib|unassign-bib|undo))?)$/;

function conflictsWith(earlier, row) {
  if (row.path === '/reports') return false;
  const finishId = path => /^\/finish\/([a-f\d]{24})\//.exec(path)?.[1];
  const target = finishId(row.path), previous = finishId(earlier.path);
  if (target && (target === previous || target === earlier.body.expectedFinishLogId)) return true;
  if (row.body.expectedFinishLogId && (row.body.expectedFinishLogId === previous || row.body.expectedFinishLogId === earlier.body.expectedFinishLogId)) return true;
  const bib = body => typeof body.bibNumber === 'string' ? body.bibNumber.trim().toUpperCase() : null;
  return earlier.path.startsWith('/finish') && row.path.startsWith('/finish') &&
    (earlier.body.overwrite || row.body.overwrite) && bib(row.body) && bib(row.body) === bib(earlier.body);
}

export function createStaffQueue({ storage, eventId, accountId, request, now = Date.now, locks, onChange = () => {}, onSent = () => {} }) {
  const key = `rf_race_ops_queue:v1:${eventId}:${accountId}`;
  let stopped = false, sending = null, inFlight = null;
  function items() {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows) || rows.some(row => row.version !== 1 || row.eventId !== eventId || row.accountId !== accountId ||
      !UUID.test(row.clientId) || row.body?.clientId !== row.clientId || row.method !== 'POST' || !allowedPath.test(row.path))) {
      throw Error('Hàng đợi trên máy không hợp lệ. Vui lòng kiểm tra trước khi gửi.');
    }
    return rows;
  }
  const visibleRows = rows => rows.map(row => row.clientId === inFlight ? { ...row, state: 'sending' } : row);
  const snapshot = () => visibleRows(items());
  function write(rows) { storage.setItem(key, JSON.stringify(rows)); onChange(visibleRows(rows)); }
  const lock = (suffix, work) => locks?.request ? locks.request(`${key}:${suffix}`, work) : Promise.resolve().then(work);
  const mutate = work => lock('ghi', () => write(work(items())));
  async function enqueue(path, body, { clientId = globalThis.crypto.randomUUID(), clockOffsetMs = 0 } = {}) {
    if (stopped) throw Error('Phiên trực đã kết thúc. Vui lòng đăng nhập lại.');
    if (!UUID.test(clientId) || !allowedPath.test(path)) throw Error('Lệnh ngày đua không hợp lệ.');
    if (path === '/reports') body = { ...body, occurredAt: body.occurredAt ?? new Date(now() + clockOffsetMs).toISOString() };
    const row = { version: 1, eventId, accountId, clientId: clientId.toLowerCase(), method: 'POST', path,
      body: JSON.parse(JSON.stringify({ ...body, clientId: clientId.toLowerCase() })), queuedAt: new Date(now()).toISOString(),
      clockOffsetMs, attempts: 0, nextAttemptAt: null, state: 'pending' };
    await mutate(rows => {
      if (rows.some(item => item.clientId === row.clientId)) throw Error('Mã lệnh đã có trong hàng đợi.');
      return [...rows, row];
    });
    return row;
  }
  async function run() {
    while (!stopped) {
      const rows = items(), waiting = [];
      let row;
      for (const candidate of rows) {
        if (candidate.state === 'blocked' || waiting.some(earlier => conflictsWith(earlier, candidate))) { waiting.push(candidate); continue; }
        row = candidate; break;
      }
      if (!row || (row.nextAttemptAt && Date.parse(row.nextAttemptAt) > now())) return;
      inFlight = row.clientId; onChange(visibleRows(rows));
      let result;
      try { result = await request(row.path, { method: row.method, body: JSON.stringify(row.body) }); }
      catch (error) {
        inFlight = null;
        const blocked = error.status >= 400 && error.status < 500 && error.status !== 429;
        const wait = error.status === 429 ? (error.retryAfterMs ?? 60000) : Math.min(60000, 1000 * 2 ** Math.min(row.attempts, 6));
        await mutate(rows => rows.map(item => item.clientId !== row.clientId ? item : { ...item, attempts: item.attempts + 1,
          state: blocked ? 'blocked' : 'pending', nextAttemptAt: blocked ? null : new Date(now() + wait).toISOString(),
          error: { status: error.status, code: error.code, message: error.message, details: error.details } }));
        if (blocked) continue;
        return;
      }
      // Đọc lại trước khi xóa để không làm mất lệnh tab khác vừa ghi trong lúc chờ API.
      inFlight = null;
      await mutate(rows => rows.filter(item => item.clientId !== row.clientId));
      onSent(result, row);
    }
  }
  function drain() {
    if (!sending) sending = lock('gui', run).finally(() => { sending = null; });
    return sending;
  }
  return { key, eventId, accountId, items, snapshot, enqueue, drain,
    resumeAuthenticated: () => mutate(rows => rows.map(row => row.state === 'blocked' && row.error?.status === 401 ? { ...row, state: 'pending', nextAttemptAt: null } : row)),
    retry: clientId => mutate(rows => rows.map(row => row.clientId === clientId && row.state === 'pending' && row.error?.status !== 429 ? { ...row, nextAttemptAt: null } : row)),
    discard: clientId => mutate(rows => rows.filter(row => row.clientId !== clientId)),
    clear: () => mutate(() => []), stop: () => { stopped = true; } };
}
