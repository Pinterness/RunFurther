// Đánh thức API trên Render trước giờ demo (P16). Render Free ngủ sau 15 phút không có request, và lần gọi đầu mất
// khoảng một phút để khởi động (DEPLOYMENT.md). Script gọi /health tới khi 200 (server chỉ trả 200 khi đã nối MongoDB),
// rồi gọi danh sách giải sắp diễn ra để chắc đọc được Atlas, rồi mở trang web trên Vercel.
//
// --keep=<phút> gọi lại mỗi 10 phút trong suốt buổi bảo vệ, tối đa 180 phút. Chỉ chạy tay trong buổi demo, không đưa
// vào lịch tự động: DEPLOYMENT.md cấm dùng ping liên tục để né cơ chế ngủ. 90 phút tốn khoảng 1,5 trong 750 giờ Free.
//
// Dùng:  node scripts/wakeApi.js            đánh thức một lần
//        node scripts/wakeApi.js --keep=90  giữ thức 90 phút
// Biến tùy chọn: API_URL (mặc định https://runfurther.onrender.com), WEB_URL (mặc định https://run-further.vercel.app).

const KEEP_MAX_MINUTES = 180;
const KEEP_INTERVAL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 90 * 1000;
const WAKE_DEADLINE_MS = 180 * 1000;
const RETRY_GAP_MS = 5 * 1000;
const realSleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const seconds = ms => `${(ms / 1000).toFixed(1)} s`;

/**
 * Đọc cờ dòng lệnh.
 * @param {string[]} argv
 * @returns {{ keepMinutes: number }} 0 là chỉ đánh thức một lần.
 */
function parseArgs(argv) {
  const flag = argv.find(arg => arg === '--keep' || arg.startsWith('--keep='));
  if (!flag) return { keepMinutes: 0 };
  const raw = flag.slice('--keep='.length);
  const minutes = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!(minutes >= 1 && minutes <= KEEP_MAX_MINUTES)) {
    throw new Error(`--keep cần số phút nguyên từ 1 tới ${KEEP_MAX_MINUTES}, ví dụ --keep=90.`);
  }
  return { keepMinutes: minutes };
}

// Một lần gọi có giới hạn thời gian: Render đang khởi động có thể giữ kết nối mà không trả lời.
async function get(url, timeoutMs) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'Cache-Control': 'no-cache' } });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

/**
 * Đánh thức một lần: /health tới khi 200 (hết hạn thì báo lỗi), rồi danh sách giải, rồi trang web (không bắt buộc).
 * clock và sleep tiêm được để test không phải chờ thật.
 * @returns {Promise<{ attempts: number, healthMs: number, events: number, eventsMs: number, web: number | string | null }>}
 */
async function wakeOnce({
  api, web = null, log = console.log, clock = Date.now, sleep = realSleep,
  timeoutMs = REQUEST_TIMEOUT_MS, deadlineMs = WAKE_DEADLINE_MS, retryGapMs = RETRY_GAP_MS,
}) {
  const start = clock();
  let attempts = 0;
  for (;;) {
    attempts += 1;
    let outcome;
    try { outcome = (await get(api + '/health', timeoutMs)).status; } catch (error) { outcome = error.name === 'TimeoutError' ? 'hết thời gian chờ' : error.message; }
    if (outcome === 200) break;
    log(`  /health lần ${attempts}: ${outcome}`);
    if (clock() - start >= deadlineMs) throw new Error(`API chưa thức sau ${seconds(clock() - start)} (${attempts} lần gọi /health).`);
    await sleep(retryGapMs);
  }
  const healthMs = clock() - start;

  const eventsStart = clock();
  const events = await get(api + '/api/events?upcoming=true', timeoutMs);
  if (events.status !== 200 || !Array.isArray(events.body?.events)) {
    throw new Error(`/health đã 200 nhưng danh sách giải trả ${events.status}: API chưa đọc được database.`);
  }
  const eventsMs = clock() - eventsStart;

  let webStatus = null;
  if (web) {
    try { webStatus = (await fetch(web, { signal: AbortSignal.timeout(timeoutMs) })).status; } catch (error) { webStatus = error.message; }
  }
  return { attempts, healthMs, events: events.body.events.length, eventsMs, web: webStatus };
}

/**
 * Giữ API thức: đánh thức ngay, rồi mỗi 10 phút một lần cho tới hết `minutes`.
 * @returns {Promise<number>} Số lượt đã đánh thức.
 */
async function keepAwake({ minutes, intervalMs = KEEP_INTERVAL_MS, log = console.log, clock = Date.now, sleep = realSleep, ...options }) {
  const end = clock() + minutes * 60 * 1000;
  let rounds = 0;
  for (;;) {
    rounds += 1;
    // Một lượt lỗi (Render chập chờn quá hạn chờ) không được làm dừng cả buổi bảo vệ: ghi lỗi rồi đợi lượt sau.
    try {
      const result = await wakeOnce({ ...options, log, clock, sleep });
      log(`${new Date().toLocaleTimeString('vi-VN')} lượt ${rounds}: API thức (${seconds(result.healthMs)}), ${result.events} giải sắp diễn ra`);
    } catch (error) {
      log(`${new Date().toLocaleTimeString('vi-VN')} lượt ${rounds} lỗi: ${error.message} Sẽ thử lại ở lượt sau.`);
    }
    if (clock() + intervalMs > end) return rounds;
    await sleep(intervalMs);
  }
}

if (require.main === module) {
  const api = (process.env.API_URL || 'https://runfurther.onrender.com').replace(/\/$/, '');
  const web = (process.env.WEB_URL || 'https://run-further.vercel.app').replace(/\/$/, '');
  (async () => {
    const { keepMinutes } = parseArgs(process.argv.slice(2));
    console.log(`Đánh thức ${api} ...`);
    if (keepMinutes) {
      // keepAwake tự đánh thức ngay ở lượt đầu, nên không gọi wakeOnce trước (tránh hai lượt liền nhau).
      console.log(`Giữ thức ${keepMinutes} phút, mỗi 10 phút gọi một lần. Bấm Ctrl+C để dừng sớm.`);
      await keepAwake({ api, web, minutes: keepMinutes });
      return;
    }
    const result = await wakeOnce({ api, web });
    console.log(`API thức sau ${seconds(result.healthMs)} (${result.attempts} lần gọi /health); danh sách giải ${seconds(result.eventsMs)}, ${result.events} giải sắp diễn ra; web ${result.web}.`);
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { wakeOnce, keepAwake, parseArgs, KEEP_MAX_MINUTES };
