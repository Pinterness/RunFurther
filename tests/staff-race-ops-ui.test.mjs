import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function stationFunction(name, context) {
  const text = source('../src/components/staff/StationShell.jsx');
  const start = text.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `Chưa có xử lý ${name} trong màn trạm`);
  const declaration = text.slice(start, text.indexOf('\n  }', start) + 4);
  return new Function(...Object.keys(context), `${declaration}; return ${name};`)(...Object.values(context));
}
const logout = await import('../src/components/site/accountLogout.mjs').catch(() => ({}));
import { staffResponseMetadata, staffResponseError } from '../src/lib/staffResponse.mjs';

const queue = await import('../src/lib/staffQueue.mjs').catch(() => ({}));
const kho = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
};
const eventId = 'e'.repeat(24), accountId = 'a'.repeat(24);
const clientId = '11111111-1111-4111-8111-111111111111';
function hangDoi(request, extra = {}) {
  assert.equal(typeof queue.createStaffQueue, 'function', 'Chưa có hàng đợi gắn với giải và tài khoản');
  return queue.createStaffQueue({ storage: kho(), eventId, accountId, request, now: () => 1800000000000, ...extra });
}

test('V4 · checkpoint bị chặn giữ lượt cùng trạm và BIB, vẫn gửi BIB khác hoặc trạm khác', async () => {
  const calls = [];
  const q = hangDoi(async (path, options) => {
    const body = JSON.parse(options.body); calls.push(body);
    if (calls.length === 1) throw Object.assign(Error('Cần xử lý'), { status: 409 });
    return { pass: {} };
  });
  const first = await q.enqueue('/checkpoint/passes', { stationId: 'b'.repeat(24), bibNumber: '21k-0001' });
  const waiting = await q.enqueue('/checkpoint/passes', { stationId: 'b'.repeat(24), bibNumber: ' 21K-0001 ' });
  await q.enqueue('/checkpoint/passes', { stationId: 'b'.repeat(24), bibNumber: '21K-0002' });
  await q.enqueue('/checkpoint/passes', { stationId: 'c'.repeat(24), bibNumber: '21K-0001' });
  await q.drain();
  assert.deepEqual(q.items().map(row => row.clientId), [first.clientId, waiting.clientId], 'Lượt cùng trạm × BIB phải chờ mục bị chặn');
  assert.equal(calls.length, 3); assert.equal(q.items()[0].state, 'blocked');
  await q.discard(first.clientId); await q.drain(); assert.equal(q.items().length, 0);
});

test('Task 7 · mất phản hồi vẫn giữ UUID và giờ lúc bấm, chỉ xóa sau khi gửi thành công', async () => {
  const calls = []; let lost = true;
  const q = hangDoi(async (path, options) => { calls.push([path, JSON.parse(options.body)]); if (lost) throw new TypeError('Mất phản hồi'); return { report: { _id: 'đã-lưu' } }; });
  await q.enqueue('/reports', { kind: 'URGENT', payload: { reason: 'Cần hỗ trợ' } }, { clientId, clockOffsetMs: 120 });
  assert.equal(q.items()[0].queuedAt, '2027-01-15T08:00:00.000Z');
  await q.drain();
  assert.equal(q.items()[0].attempts, 1);
  lost = false;
  await q.retry(clientId); await q.drain();
  assert.deepEqual(calls[0], calls[1]); assert.equal(q.items().length, 0);
});

test('Task 7 · không gửi hàng đợi của tài khoản khác và không lưu mã đăng nhập', async () => {
  const storage = kho(); let sent = 0;
  const a = hangDoi(async () => { sent++; return {}; }, { storage });
  await a.enqueue('/reports', { kind: 'NOTE' }, { clientId });
  const b = hangDoi(async () => { sent++; return {}; }, { storage, accountId: 'b'.repeat(24) });
  await b.drain(); assert.equal(sent, 0); assert.equal(a.items().length, 1);
  assert.equal(a.key, `rf_race_ops_queue:v1:${eventId}:${accountId}`);
  assert.equal(JSON.stringify(a.items()).includes('loginCode'), false);
  await a.clear(); assert.equal(a.items().length, 0);
});

for (const status of [401, 403, 409, 400]) test(`Task 7 · lỗi ${status} giữ mục để người trực xử lý, không tự ghi đè`, async () => {
  let sent = 0;
  const q = hangDoi(async () => { sent++; throw Object.assign(Error('Cần xử lý'), { status, code: 'MA_LOI', details: { revision: 2 } }); });
  await q.enqueue('/reports', {}, { clientId }); await q.drain(); await q.drain();
  assert.equal(sent, 1); assert.equal(q.items().length, 1);
  assert.equal(q.items()[0].error.status, status); assert.deepEqual(q.items()[0].error.details, { revision: 2 });
});

test('Task 7 · 429 chờ Retry-After và giữ thứ tự gửi', async () => {
  let now = 1800000000000, calls = 0;
  const q = hangDoi(async () => { calls++; if (calls === 1) throw Object.assign(Error('Chờ'), { status: 429, retryAfterMs: 15000 }); return {}; }, { now: () => now });
  await q.enqueue('/reports', {}, { clientId });
  await q.enqueue('/reports', {}, { clientId: '22222222-2222-4222-8222-222222222222' });
  await q.drain(); now += 14999; await q.drain(); assert.equal(calls, 1);
  now++; await q.drain(); assert.equal(calls, 3); assert.equal(q.items().length, 0);
});

test('Task 7 · hai tab không xóa mục mới thêm khi phản hồi cũ về', async () => {
  const storage = kho(); let release;
  const a = hangDoi(() => new Promise(resolve => { release = resolve; }), { storage });
  const b = hangDoi(async () => ({}), { storage });
  await a.enqueue('/reports', {}, { clientId });
  const sending = a.drain();
  await new Promise(resolve => setImmediate(resolve));
  await b.enqueue('/reports', { kind: 'NOTE' }, { clientId: '22222222-2222-4222-8222-222222222222' });
  a.stop(); release({}); await sending;
  assert.equal(b.items().length, 1); assert.equal(b.items()[0].body.kind, 'NOTE');
});

test('Task 7 · lỗi lưu trên máy phải báo ngay, không báo đã lưu giả', async () => {
  const q = hangDoi(async () => ({}), { storage: { getItem: () => null, setItem: () => { throw Error('QuotaExceeded'); } } });
  await assert.rejects(q.enqueue('/reports', {}, { clientId }), /QuotaExceeded/);
});

test('Task 7 · đăng nhập lại đúng tài khoản tiếp tục mục 401, giữ nguyên mục 409', async () => {
  let fail = true;
  const q = hangDoi(async () => { if (fail) throw Object.assign(Error('Cần đăng nhập'), { status: 401 }); return {}; });
  await q.enqueue('/reports', {}, { clientId }); await q.drain();
  assert.equal(typeof q.resumeAuthenticated, 'function', 'Chưa tiếp tục hàng đợi sau khi đăng nhập lại');
  fail = false; await q.resumeAuthenticated(); await q.drain();
  assert.equal(q.items().length, 0);
  const conflict = hangDoi(async () => { throw Object.assign(Error('Xung đột'), { status: 409 }); });
  await conflict.enqueue('/reports', {}, { clientId }); await conflict.drain(); await conflict.resumeAuthenticated();
  assert.equal(conflict.items()[0].state, 'blocked');
});

test('Task 7 · metadata giữ độ lệch từ Date, Retry-After và chi tiết lỗi không có code', () => {
  const response = new Response('{}', { status: 429, headers: { Date: 'Thu, 03 Dec 2026 00:00:00 GMT', 'Retry-After': '15' } });
  const now = Date.parse('2026-12-03T00:00:00Z');
  const meta = staffResponseMetadata(response, now - 1000, now);
  assert.equal(meta.clockOffsetMs, 500); assert.equal(meta.retryAfterMs, 15000);
  assert.equal(staffResponseError(response, { message: 'Chờ' }, meta).status, 429);
});

const ops = await import('../src/lib/staffOps.mjs').catch(() => ({}));
import { readStaffFeed, upsertStaffRows } from '../src/lib/staffFeed.mjs';

test('Task 9 · đọc hết cursor rồi ghép theo id, nhận cả đã nhận và đã đóng', async () => {
  const paths = [];
  const pages = [
    { reports: [{ _id: 'a', status: 'OPEN' }], hasMore: true, nextSince: '2026-12-03T00:00:00.000Z', nextId: 'a'.repeat(24) },
    { reports: [{ _id: 'b', status: 'OPEN' }], hasMore: false, nextSince: '2026-12-03T00:00:01.000Z', nextId: null },
  ];
  const first = await readStaffFeed(async path => { paths.push(path); return pages.shift(); }, '/reports', 'reports');
  assert.equal(first.rows.length, 2); assert.match(paths[1], /since=.+&afterId=/);
  const second = await readStaffFeed(async path => { paths.push(path); return { reports: [{ _id: 'a', status: 'CLOSED' }, { _id: 'b', status: 'ACKNOWLEDGED' }], hasMore: false, nextSince: '2026-12-03T00:00:02.000Z', nextId: null }; }, '/reports', 'reports', first.since);
  assert.equal(paths[2].includes('afterId'), false);
  assert.deepEqual(upsertStaffRows(first.rows, second.rows).map(row => row.status), ['CLOSED', 'ACKNOWLEDGED']);
});

test('Task 9 · số ước tính giữ đúng stats, DNF chờ không bị trừ thêm', () => {
  assert.equal(typeof ops.opsTotals, 'function', 'Chưa có số liệu Phòng điều hành theo hợp đồng stats');
  assert.deepEqual(ops.opsTotals({ categories: [{ started: 100, finished: 40, dnf: 2, dnfPending: 3, onCourse: 58 }, { started: 20, finished: 5, dnf: 1, dnfPending: 1, onCourse: 14 }], unassignedFinishCount: 4 }),
    { started: 120, finished: 45, dnf: 3, dq: 0, dnfPending: 4, onCourse: 72, unassignedFinishCount: 4 });
});

test('Task 9 · chỉ báo âm thanh cho báo khẩn mới chưa nhận, không báo lại khi đóng', () => {
  assert.equal(typeof ops.newUrgentReports, 'function', 'Chưa nhận diện báo khẩn mới');
  const old = [{ _id: 'a', kind: 'URGENT', status: 'OPEN' }];
  assert.deepEqual(ops.newUrgentReports(old, [{ ...old[0], status: 'CLOSED' }, { _id: 'b', kind: 'URGENT', status: 'OPEN' }]).map(row => row._id), ['b']);
});

test('Task 9 · DNF chỉ hiện xác nhận khi session cấp quyền và là Chủ giải', () => {
  assert.equal(typeof ops.canConfirmDnf, 'function', 'Chưa chặn xác nhận DNF theo quyền session');
  assert.equal(ops.canConfirmDnf({ staff: { accountType: 'STAFF_MANAGER' }, raceOps: { canConfirmDnf: true } }), false);
  assert.equal(ops.canConfirmDnf({ staff: { accountType: 'EVENT_ADMIN' }, raceOps: {} }), false);
  assert.equal(ops.canConfirmDnf({ staff: { accountType: 'EVENT_ADMIN' }, raceOps: { canConfirmDnf: true } }), true);
});

test('Task 9 · lọc theo trạm và mức độ, xe chốt cuối dùng trạm đã báo gần nhất', () => {
  assert.equal(typeof ops.filterOpsReports, 'function', 'Chưa lọc sự kiện theo trạm và mức độ');
  const rows = [{ _id: 'a', stationId: 's1', severity: 'HIGH', kind: 'SWEEP', createdAt: '2026-12-03T01:00:00Z' }, { _id: 'b', stationId: 's2', severity: 'LOW', kind: 'SWEEP', createdAt: '2026-12-03T02:00:00Z' }];
  assert.deepEqual(ops.filterOpsReports(rows, 's1', 'HIGH').map(row => row._id), ['a']);
  assert.equal(ops.latestSweep(rows).stationId, 's2');
});

const navigation = await import('../src/lib/staffNavigation.mjs').catch(() => ({}));

test('F1 · mất mạng, 5xx và 429 giữ màn trạm; chỉ mất quyền mới xóa phiên', () => {
  assert.equal(typeof navigation.keepStaffSession, 'function', 'Mất mạng đang xóa phiên trực');
  for (const status of [undefined, 500, 503, 429, 400]) assert.equal(navigation.keepStaffSession({ status }), true);
  for (const status of [401, 403, 404]) assert.equal(navigation.keepStaffSession({ status }), false);
});

const timing = await import('../src/lib/staffTiming.mjs').catch(() => ({}));
test('F2 · mục lỗi không chặn báo khẩn, nhưng giữ lệnh cùng lần về và ghi đè cùng BIB', async () => {
  const sent = [], id = 'f'.repeat(24);
  const q = hangDoi(async (path, options) => {
    const body = JSON.parse(options.body); sent.push(body.label);
    if (body.label === 'lỗi') throw Object.assign(Error('Xung đột'), { status: 409 });
    return {};
  });
  const commands = [
    [`/finish/${id}/assign-bib`, { label: 'lỗi', bibNumber: '21K-001' }],
    [`/finish/${id}/undo`, { label: 'cùng lần về' }],
    ['/finish', { label: 'ghi đè cùng BIB', bibNumber: '21k-001', overwrite: true }],
    ['/finish', { label: 'BIB khác', bibNumber: '21K-002' }],
    ['/reports', { label: 'báo khẩn', kind: 'URGENT', bibNumber: '21K-001' }],
  ];
  for (const [path, body] of commands) await q.enqueue(path, body);
  await q.drain();
  assert.deepEqual(sent, ['lỗi', 'BIB khác', 'báo khẩn']);
  assert.deepEqual(q.items().map(row => row.body.label), ['lỗi', 'cùng lần về', 'ghi đè cùng BIB']);
  await q.discard(q.items()[0].clientId); await q.drain(); assert.equal(q.items().length, 0);
});

test('F2 · thêm mục khi đang gửi vẫn phân biệt đang gửi và chờ gửi, không lưu trạng thái gửi dở', async () => {
  let release, visible;
  const q = hangDoi(() => new Promise(resolve => { release = resolve; }), { onChange: rows => visible = rows });
  await q.enqueue('/reports', {}, { clientId }); const sending = q.drain();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(visible[0].state, 'sending');
  await q.enqueue('/reports', {});
  assert.deepEqual(visible.map(row => row.state), ['sending', 'pending']);
  assert.deepEqual(q.snapshot().map(row => row.state), ['sending', 'pending']);
  assert.deepEqual(q.items().map(row => row.state), ['pending', 'pending']);
  q.stop(); release({}); await sending;
});

test('F3 · thoát Bearer dùng chung đăng xuất site, xóa token và báo đổi tài khoản', () => {
  assert.equal(typeof logout.logoutAccount, 'function', 'Thoát cổng vẫn giữ rf_token');
  const storage = kho(), events = [];
  storage.setItem('rf_token', 'token-cu'); storage.setItem('rf_user', '{}');
  logout.logoutAccount(storage, event => events.push(event.type));
  assert.equal(storage.getItem('rf_token'), null); assert.equal(storage.getItem('rf_user'), null);
  assert.deepEqual(events, ['rf-auth']);
  for (const file of ['StaffPortal', '../site/SiteHeader']) assert.match(source(`../src/components/staff/${file}.jsx`), /logoutAccount\(/);
  assert.ok(source('../src/components/staff/StaffPortal.jsx').includes('Thoát sẽ đăng xuất tài khoản RunFurther trên máy này và xóa hàng đợi.'));
});

test('F3 · Bearer vừa bị từ chối quyền vẫn đăng xuất site khi thoát; phiên PIN giữ tài khoản site', async () => {
  const text = source('../src/components/staff/StaffPortal.jsx'), marker = 'onClick={async () => {';
  const start = text.indexOf(marker), end = text.indexOf('}}>Thoát cổng nhân sự', start);
  assert.ok(start >= 0 && end > start);
  for (const pin of [false, true]) {
    const storage = kho(), sessionStorage = kho(), messages = [], routes = [];
    storage.setItem('rf_token', 'tai-khoan-site'); storage.setItem('rf_user', '{}');
    let cleared = false;
    const context = { identityRef: { current: pin ? { credential: 'pin:FIXTURE' } : null }, authKind: { current: pin ? 'pin' : 'bearer' },
      queueRef: { current: { eventId, accountId, items: () => [{}], stop() {}, clear: async () => { cleared = true; } } },
      eventId, eventSlug: 'giai', data: null, sessionStorage, window: { confirm: message => { messages.push(message); return true; } },
      logoutAccount: () => logout.logoutAccount(storage, () => {}), setData() {}, setError: message => assert.fail(message), router: { replace: path => routes.push(path) } };
    const exit = new Function(...Object.keys(context), `return async () => {${text.slice(start + marker.length, end)}};`)(...Object.values(context));
    await exit();
    assert.equal(storage.getItem('rf_token'), pin ? 'tai-khoan-site' : null);
    assert.equal(cleared, true); assert.deepEqual(routes, ['/events/giai/staff-login']);
    if (!pin) assert.deepEqual(messages, ['Thoát sẽ đăng xuất tài khoản RunFurther trên máy này và xóa hàng đợi.']);
  }
});

test('F4 · báo cáo giữ giờ bấm đã chỉnh server; xe chốt cuối theo giờ bấm thay vì giờ gửi', async () => {
  const q = hangDoi(async () => ({}));
  await q.enqueue('/reports', { kind: 'SWEEP' }, { clientId, clockOffsetMs: 700 });
  assert.equal(q.items()[0].body.occurredAt, '2027-01-15T08:00:00.700Z');
  const rows = [
    { _id: 'a', kind: 'SWEEP', stationId: 'km21', occurredAt: '2026-12-03T01:00:00Z', createdAt: '2026-12-03T03:00:00Z' },
    { _id: 'b', kind: 'SWEEP', stationId: 'km42', occurredAt: '2026-12-03T02:00:00Z', createdAt: '2026-12-03T02:00:01Z' },
  ];
  assert.equal(ops.latestSweep(rows).stationId, 'km42');
  assert.equal(ops.latestSweep([{ ...rows[0], occurredAt: undefined }, rows[1]]).stationId, 'km21');
});

test('F5 · điều hành thấy tên và giờ người nhận, người đóng; bản cũ không lộ mã tài khoản', () => {
  assert.equal(typeof ops.reportHandling, 'function', 'Báo cáo chưa hiện người nhận và người đóng');
  const report = { acknowledgedByName: 'Lan', acknowledgedAt: '2026-12-03T01:00:00Z', closedByName: 'Bình', closedAt: '2026-12-03T02:00:00Z' };
  assert.deepEqual(ops.reportHandling(report), ['Đã nhận: Lan, lúc 08:00:00 3/12/2026', 'Đã đóng: Bình, lúc 09:00:00 3/12/2026']);
  assert.deepEqual(ops.reportHandling({}), []);
  assert.match(ops.reportHandling({ acknowledgedAt: report.acknowledgedAt })[0], /Đã nhận: Chưa có tên, lúc/);
  assert.match(source('../src/components/staff/OpsRoom.jsx'), /reportHandling\(report\)/);
});

test('F6 · gỡ BIB quá 60 giây giữ revision, lý do và gửi lại cùng lệnh qua hàng đợi', async () => {
  const id = 'f'.repeat(24), sent = []; let lost = true;
  const q = hangDoi(async (path, options) => { sent.push([path, JSON.parse(options.body)]); if (lost) throw Error('Mất phản hồi'); return {}; });
  await q.enqueue(`/finish/${id}/unassign-bib`, { expectedRevision: 3, reason: 'Đọc nhầm BIB' }, { clientId });
  await q.drain(); lost = false; await q.retry(clientId); await q.drain();
  assert.deepEqual(sent[0], sent[1]); assert.equal(q.items().length, 0);
  assert.deepEqual(timing.waitingFinishes([{ _id: id, categoryId: 'c', wave: '', bibNumber: null, revision: 4 }], 'c', '').map(row => row._id), [id]);
  const ui = source('../src/components/staff/TimingStation.jsx');
  assert.ok(ui.includes('unassign-bib') && ui.includes('Lý do gỡ BIB'), 'Chưa có biểu mẫu gỡ BIB có lý do');
});

test('F7 · nhập giờ Việt Nam có giây, đổi UTC đúng dù máy dùng múi giờ khác', () => {
  assert.equal(typeof timing.vietnamTimeToUtc, 'function', 'Ô sửa giờ vẫn bắt nhập ISO UTC');
  assert.equal(timing.vietnamTimeToUtc('2026-12-03T08:09:10'), '2026-12-03T01:09:10.000Z');
  assert.equal(timing.vietnamTimeToUtc('2026-01-01T00:00:01'), '2025-12-31T17:00:01.000Z');
  assert.equal(timing.utcToVietnamTime('2026-12-03T01:09:10.123Z'), '2026-12-03T08:09:10.123');
  for (const value of ['2026-02-30T08:09:10', '2026-12-03T08:09', '2026-12-03T25:00:00', '']) assert.equal(timing.vietnamTimeToUtc(value), null);
});

test('F8 · lưu hoặc hủy báo cáo trả focus về đúng nút đã mở', async () => {
  let focus = 0, kind, reason, bib;
  const reportOpener = { current: null }, button = { focus: () => focus++ };
  const context = { reportOpener, setKind: value => kind = value, setReason: value => reason = value, setBib: value => bib = value };
  const open = stationFunction('openReport', context), closeReport = stationFunction('closeReport', context);
  open('SWEEP', 'Xe đã qua', button); assert.equal(kind, 'SWEEP'); assert.equal(reason, 'Xe đã qua'); assert.equal(bib, '');
  closeReport(); assert.equal(kind, null); assert.equal(focus, 1);
  open('URGENT', '', button);
  const send = stationFunction('sendReport', { ...context, kind: 'URGENT', bib: '', reason: 'Cần trợ giúp', submit: async () => {}, setBusy: () => {}, setError: () => {}, closeReport });
  await send({ preventDefault() {} }); assert.equal(focus, 2);
  const ui = source('../src/components/staff/StationShell.jsx');
  assert.match(ui, /onClick=\{closeReport\}>Hủy/);
  assert.equal((ui.match(/openReport\([^\n]*?e.currentTarget/g) || []).length, 3);
});

test('F9 · mỗi lần lưu mất sóng thông báo số mục mới, không phụ thuộc nhịp đồng hồ', async () => {
  const notices = [], q = hangDoi(async () => ({}));
  const submit = stationFunction('submit', { queue: q, offset: { current: 0 }, setNotice: value => notices.push(value), setError: () => {}, navigator: { onLine: false } });
  await submit('/reports', { kind: 'URGENT' }); await submit('/reports', { kind: 'URGENT' });
  assert.deepEqual(notices, ['Đã lưu trên máy, chờ gửi (1 mục)', 'Đã lưu trên máy, chờ gửi (2 mục)']);
  const text = source('../src/components/staff/StationShell.jsx');
  assert.match(text, /aria-atomic="true"/);
  assert.equal(text.slice(text.indexOf('const tick ='), text.indexOf('const connection =')).includes('setNotice'), false);
});

test('F10 · nút hoàn tác quá hạn nối tới giải thích 60 giây và cách sửa', () => {
  const text = source('../src/components/staff/TimingStation.jsx');
  assert.ok(text.includes('Đã quá 60 giây nên không hoàn tác được. Dùng Sửa giờ hoặc Gỡ BIB.'), 'Hoàn tác bị khóa chưa có giải thích');
  assert.match(text, /aria-describedby=\{[^}]*`undo-expired-\$\{row\._id\}`/);
  assert.match(text, /id=\{`undo-expired-\$\{row\._id\}`\}/);
});

test('F11 · liên kết đầu cổng nhân sự có vùng bấm tối thiểu 44px', () => {
  const css = source('../src/components/staff/staff.css');
  const rule = css.match(/\.staff-topbar\s*>\s*a\s*\{([^}]+)\}/)?.[1] || '';
  assert.match(rule, /min-height:\s*44px/, 'Liên kết đầu cổng chỉ cao khoảng một dòng chữ');
  assert.match(rule, /min-width:\s*44px/);
});

test('F12 · giải thích Bỏ cuộc và cách tính giờ súng, thời gian chip bằng tiếng Việt', () => {
  const ui = source('../src/components/staff/OpsRoom.jsx');
  assert.ok(ui.includes('Bỏ cuộc (DNF) đã xác nhận'), 'Số liệu còn dùng DNF đã xác nhận');
  assert.ok(ui.includes('Bỏ cuộc (DNF) chờ xác nhận'));
  assert.ok(source('../src/app/(site)/events/[eventSlug]/results/page.jsx').includes('Giờ súng tính từ lúc bấm súng xuất phát của cự ly; thời gian chip tính từ lúc người chạy qua thảm xuất phát.'));
});
test('Task 8 · nhận hết trang trước khi chọn 20 số thứ tự mới nhất, cập nhật không thành lần về mới', async () => {
  assert.equal(typeof timing.timingRows, 'function', 'Chưa có danh sách vạch đích theo số thứ tự');
  const rows = Array.from({ length: 205 }, (_, i) => ({ _id: String(i), seq: i + 1, categoryId: 'c', wave: 'B', revision: 1 }));
  let page = 0;
  const feed = await readStaffFeed(async () => ++page === 1 ? { finishLogs: rows.slice(0, 200), hasMore: true, nextSince: '2026-12-03T00:00:00Z', nextId: 'a'.repeat(24) } : { finishLogs: rows.slice(200), hasMore: false, nextSince: '2026-12-03T00:00:01Z' }, '/finish', 'finishLogs');
  const merged = upsertStaffRows(feed.rows, [{ ...rows[0], revision: 2, bibNumber: '21K-0001' }]);
  assert.deepEqual(timing.timingRows(merged).map(row => row.seq), Array.from({ length: 20 }, (_, i) => 205 - i));
  assert.equal(merged.length, 205);
});
test('Task 8 · máy nhập BIB ghép số chờ sớm nhất đúng cự ly đợt, kể cả ngoài 20 dòng', () => {
  assert.equal(typeof timing.waitingFinishes, 'function', 'Chưa có ghép BIB theo số thứ tự');
  const rows = [{ _id: 'a', seq: 1, categoryId: 'c', wave: 'B' }, { _id: 'b', seq: 2, categoryId: 'c', wave: 'A' }, { _id: 'c', seq: 3, categoryId: 'c', wave: 'B', undoneAt: 'x' }, { _id: 'd', seq: 4, categoryId: 'c', wave: 'B', supersededBy: 'x' }, { _id: 'e', seq: 5, categoryId: 'c', wave: 'B', bibNumber: '21K-0001' }];
  assert.deepEqual(timing.waitingFinishes(rows, 'c', 'B').map(row => row.seq), [1]);
});
test('Task 8 · gán BIB giữ revision và số đã chọn, không tự ghép sang lần về khác', () => {
  assert.equal(typeof timing.assignBibCommand, 'function', 'Chưa có lệnh gán BIB giữ revision');
  assert.deepEqual(timing.assignBibCommand({ _id: 'a', seq: 17, revision: 3 }, ' 21k-001 '), { path: '/finish/a/assign-bib', body: { bibNumber: '21K-001', expectedRevision: 3 } });
});
test('Task 8 · hoàn tác theo giờ server nhận, không theo giờ bấm mất sóng', () => {
  assert.equal(typeof timing.canUndoFinish, 'function', 'Chưa có hạn hoàn tác theo giờ nhận');
  const now = Date.parse('2026-12-03T01:05:00Z'), row = { tappedAt: '2026-12-03T01:00:00Z', receivedAt: '2026-12-03T01:04:00Z' };
  assert.equal(timing.canUndoFinish(row, now), true);
  assert.equal(timing.canUndoFinish(row, now + 1), false);
  assert.equal(timing.canUndoFinish({ ...row, supersededBy: 'x' }, now), false);
});
test('Task 8 · đồng hồ ưu tiên súng đúng đợt, dự phòng súng cả cự ly và không hiện giờ âm', () => {
  assert.equal(typeof timing.timingGun, 'function', 'Chưa có đồng hồ theo súng của đợt');
  const all = { categoryId: 'c', wave: '', startedAt: '2026-12-03T00:00:00Z' }, b = { categoryId: 'c', wave: 'B', startedAt: '2026-12-03T00:10:00Z' };
  assert.equal(timing.timingGun([all, b], 'c', 'B'), b);
  assert.equal(timing.timingGun([all, b], 'c', 'A'), all);
  assert.equal(timing.elapsedTime(b, Date.parse('2026-12-03T10:12:11Z')), '10:02:11');
  assert.equal(timing.elapsedTime(b, Date.parse(all.startedAt)), '0:00:00');
});
test('Task 8 · mất phản hồi ghi đích gửi lại cùng UUID, thời điểm và phạm vi', async () => {
  const calls = []; let lost = true;
  const q = hangDoi(async (path, options) => { calls.push([path, JSON.parse(options.body)]); if (lost) throw new TypeError('Mất phản hồi'); return {}; });
  await q.enqueue('/finish', { bibNumber: null, categoryId: 'c', wave: 'B', tappedAt: '2026-12-03T01:00:00Z' }, { clientId, clockOffsetMs: 500 });
  await q.drain(); lost = false; await q.retry(clientId); await q.drain();
  assert.deepEqual(calls[0], calls[1]); assert.equal(q.items().length, 0);
});
test('Task 8 · đang gõ BIB thì ghim số thứ tự và revision, máy khác xử lý không tự nhảy sang số tiếp', () => {
  assert.equal(typeof timing.bibAssignmentTarget, 'function', 'Chưa ghim lần về khi bắt đầu gõ BIB');
  const first = { _id: 'a', seq: 17, revision: 1 }, second = { _id: 'b', seq: 18, revision: 1 };
  assert.equal(timing.bibAssignmentTarget([first, second], '', null), first);
  assert.equal(timing.bibAssignmentTarget([first, second], '', first), first);
  assert.equal(timing.bibAssignmentTarget([second], '', first), null);
  assert.equal(timing.bibAssignmentTarget([{ ...first, revision: 2 }, second], '', first), null);
  assert.equal(timing.bibAssignmentTarget([second], second._id, null), second);
});
test('Task 8 · phản hồi thăm dò cũ không làm lùi revision vừa gán BIB', () => {
  assert.equal(typeof timing.mergeTimingRows, 'function', 'Chưa giữ revision mới khi phản hồi về lệch thứ tự');
  const saved = { _id: 'a', revision: 2, bibNumber: '21K-0001' };
  assert.deepEqual(timing.mergeTimingRows([saved], [{ _id: 'a', revision: 1, bibNumber: null }]), [saved]);
});
test('Task 10 · quyền Tính giờ và Điều hành lấy từ session, không suy từ operational', () => {
  assert.equal(typeof navigation.staffCapabilities, 'function', 'Chưa có điều hướng theo quyền session');
  assert.deepEqual(navigation.staffCapabilities({ operational: true, raceOps: {} }), { canTime: false, canOps: false });
  assert.deepEqual(navigation.staffCapabilities({ operational: false, raceOps: { canEditFinish: true, canReadReports: false } }), { canTime: true, canOps: false });
});

test('Task 10 · Chủ giải và Quản lý vào ops; không chuyển tới màn trạm chưa tồn tại', () => {
  assert.equal(typeof navigation.staffDestination, 'function', 'Chưa chọn đúng màn trạm đã có');
  for (const accountType of ['EVENT_ADMIN', 'STAFF_MANAGER']) assert.equal(navigation.staffDestination({ staff: { accountType }, raceOps: { canReadReports: true } }), '/ops');
  assert.equal(navigation.staffDestination({ staff: { accountType: 'TIMING' }, raceOps: { canEditFinish: true } }), '/timing');
  assert.equal(navigation.staffDestination({ staff: { accountType: 'TIMING' }, raceOps: { canEditFinish: true } }, ['ops', 'timing']), '/timing');
  for (const accountType of ['WATER_STATION', 'MEDICAL', 'CHECKPOINT', 'MARSHAL', 'VOLUNTEER']) assert.equal(navigation.staffDestination({ staff: { accountType }, operational: true }), '');
});

test('Task 10 · sau đăng nhập đọc session rồi mới chọn quầy, hết quyền không chuyển', () => {
  assert.equal(typeof navigation.staffLoginDestination, 'function', 'Đăng nhập chưa dùng session chọn màn');
  assert.equal(navigation.staffLoginDestination({ staff: { accountType: 'CHECKIN' }, operational: true }), '/checkin');
  assert.equal(navigation.staffLoginDestination({ staff: { accountType: 'RACE_KIT' }, operational: true }), '/race-kit');
  assert.equal(navigation.staffLoginDestination({ staff: { accountType: 'CHECKIN' }, operational: false }), '');
  assert.equal(navigation.staffDestination({ staff: { accountType: 'EVENT_ADMIN' }, raceOps: {} }), '');
});

test('Task 10 · trang phân công giữ chỗ duyệt tình nguyện viên cho Quản lý và Chủ giải', () => {
  assert.equal(typeof navigation.staffAssignmentDestination, 'function', 'Chưa giữ trang phân công cho người quản lý nhân sự');
  assert.equal(navigation.staffAssignmentDestination({ staff: { accountType: 'STAFF_MANAGER' }, raceOps: { canReadReports: true } }), '');
  assert.equal(navigation.staffAssignmentDestination({ staff: { accountType: 'EVENT_ADMIN' }, raceOps: { canReadReports: true } }), '');
  assert.equal(navigation.staffAssignmentDestination({ staff: { accountType: 'TIMING' }, raceOps: { canEditFinish: true } }, ['timing']), '/timing');
});
