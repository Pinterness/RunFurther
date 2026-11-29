// Script đánh thức API trước giờ demo (P16, scripts/wakeApi.js), thử với một server HTTP giả trên máy: Render Free đang
// ngủ thì trả 503 hoặc treo, script phải gọi lại tới khi /health 200, rồi gọi API đọc DB để chắc Atlas đã sẵn sàng.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { wakeOnce, keepAwake, parseArgs, KEEP_MAX_MINUTES } = require('../scripts/wakeApi');

// Server giả: mỗi đường dẫn có một hàng phản hồi; 'hang' là không trả lời (giống Render đang khởi động).
async function fakeApi(plan) {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push(req.url);
    const queue = plan[req.url.split('?')[0]] || [];
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (!next || next === 'hang') return;
    res.writeHead(next.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(next.body ?? {}));
  });
  server.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const close = () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
  return { api: `http://127.0.0.1:${server.address().port}`, calls, close };
}

// Đồng hồ giả: sleep chỉ cộng thời gian, nên test không phải chờ 5 giây hay 10 phút thật.
function fakeClock() {
  let now = 0;
  const sleeps = [];
  return { clock: () => now, sleep: async ms => { sleeps.push(ms); now += ms; }, sleeps };
}

const quiet = () => {};
const OK_HEALTH = { status: 200, body: { status: 'ok' } };
const OK_EVENTS = { status: 200, body: { events: [{ slug: 'a' }, { slug: 'b' }], pagination: {} } };

test('API đang ngủ trả 503 thì gọi lại /health tới khi 200, rồi gọi danh sách giải để Atlas sẵn sàng', async () => {
  const server = await fakeApi({ '/health': [{ status: 503 }, { status: 503 }, OK_HEALTH], '/api/events': [OK_EVENTS] });
  const time = fakeClock();
  try {
    const result = await wakeOnce({ api: server.api, ...time, log: quiet, retryGapMs: 5000 });
    assert.equal(result.attempts, 3);
    assert.equal(result.events, 2);
    assert.deepEqual(server.calls, ['/health', '/health', '/health', '/api/events?upcoming=true']);
    assert.deepEqual(time.sleeps, [5000, 5000]);
  } finally { await server.close(); }
});

test('một lần gọi bị treo thì hết thời gian chờ rồi gọi lại, không kẹt mãi', async () => {
  const server = await fakeApi({ '/health': ['hang', OK_HEALTH], '/api/events': [OK_EVENTS] });
  try {
    const started = Date.now();
    const result = await wakeOnce({ api: server.api, ...fakeClock(), log: quiet, timeoutMs: 200 });
    assert.equal(result.attempts, 2);
    // Phải là timeout 200 ms của script cắt lần gọi treo. Thiếu timeout thì Node tự cắt sau 300 giây rồi gọi lại vẫn
    // thành công, nên chỉ đếm số lần gọi là không đủ (soát 29-11).
    assert.ok(Date.now() - started < 3000, `chờ ${Date.now() - started} ms`);
  } finally { await server.close(); }
});

test('quá hạn chờ mà /health vẫn chưa 200 thì báo lỗi rõ ràng', async () => {
  const server = await fakeApi({ '/health': [{ status: 503 }] });
  try {
    await assert.rejects(wakeOnce({ api: server.api, ...fakeClock(), log: quiet, retryGapMs: 5000, deadlineMs: 20000 }), /chưa thức/);
  } finally { await server.close(); }
});

test('/health đã 200 nhưng danh sách giải lỗi thì vẫn báo lỗi, vì demo cần đọc được DB', async () => {
  const server = await fakeApi({ '/health': [OK_HEALTH], '/api/events': [{ status: 500, body: { message: 'lỗi' } }] });
  try {
    await assert.rejects(wakeOnce({ api: server.api, ...fakeClock(), log: quiet }), /danh sách giải/);
  } finally { await server.close(); }
});

test('--keep nhận số phút từ 1 tới mức trần; thiếu cờ là chỉ đánh thức một lần', () => {
  assert.deepEqual(parseArgs([]), { keepMinutes: 0 });
  assert.deepEqual(parseArgs(['--keep=90']), { keepMinutes: 90 });
  assert.deepEqual(parseArgs([`--keep=${KEEP_MAX_MINUTES}`]), { keepMinutes: KEEP_MAX_MINUTES });
  for (const bad of ['--keep=0', '--keep=-5', '--keep=abc', '--keep=', '--keep', `--keep=${KEEP_MAX_MINUTES + 1}`, '--keep=1.5']) {
    assert.throws(() => parseArgs([bad]), /--keep/, bad);
  }
});

test('--keep=30 gọi lại mỗi 10 phút trong 30 phút: 4 lượt, rồi tự dừng', async () => {
  const server = await fakeApi({ '/health': [OK_HEALTH], '/api/events': [OK_EVENTS] });
  const time = fakeClock();
  try {
    const rounds = await keepAwake({ api: server.api, ...time, log: quiet, minutes: 30 });
    assert.equal(rounds, 4);
    assert.equal(server.calls.filter(url => url === '/health').length, 4);
    assert.deepEqual(time.sleeps, [600000, 600000, 600000]);
  } finally { await server.close(); }
});

test('giữ thức: một lượt Render chập chờn không làm dừng cả buổi, lượt sau vẫn gọi tiếp', async () => {
  // Lượt đầu: /health 503 hai lần tới hạn chờ 5 s (giờ giả) thì lỗi; lượt sau 10 phút: 200.
  const server = await fakeApi({ '/health': [{ status: 503 }, { status: 503 }, OK_HEALTH], '/api/events': [OK_EVENTS] });
  const lines = [];
  try {
    // 11 phút: lượt lỗi đầu tốn 5 giây giả, lượt sau ở phút 10 phút 5 giây vẫn nằm trong khung giữ thức.
    const rounds = await keepAwake({ api: server.api, ...fakeClock(), log: line => lines.push(line), minutes: 11, retryGapMs: 5000, deadlineMs: 5000 });
    assert.equal(rounds, 2);
    assert.ok(lines.some(line => /lỗi/.test(line)), lines.join(String.fromCharCode(10)));
    assert.ok(lines.some(line => /API thức/.test(line)), lines.join(String.fromCharCode(10)));
  } finally { await server.close(); }
});
