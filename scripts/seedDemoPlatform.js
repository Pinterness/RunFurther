// Bộ dữ liệu sống cho cả nền tảng (P16 giai đoạn 2): hai ban tổ chức, tám giải ở đủ các trạng thái (đang mở có cự ly
// kín suất, đã đóng có check-in và phát kit, đã chạy xong có kết quả, sắp mở, nháp, đã hủy, bị Super Admin ẩn), người
// chạy có vé, tình nguyện viên, đơn xin làm ban tổ chức đang chờ và bị từ chối, phiếu hỗ trợ.
//
// Cách làm, rút từ lý do bộ seed cũ phải dọn (ghi thẳng model, quotaSold không khớp vé, mật khẩu công khai):
// - Mọi thao tác ghi đi qua REST API thật của app (đăng ký, giữ chỗ, xác nhận, duyệt đơn…), nên số suất, BIB, quyền
//   và mọi luật nghiệp vụ được áp như khi người dùng bấm trên web. Chỉ phần "đã có chưa" là đọc thẳng DB (chỉ đọc),
//   nhờ vậy chạy lại không phải đăng nhập lại từng tài khoản và không chạm giới hạn 30 lần/phút của /api/auth.
// - Không giả tiền, không nhận tiền thật cho giải giả: mọi cự ly của giải demo đang mở bán đều miễn phí (xác nhận
//   ngay, không đụng ví); cự ly có giá chỉ nằm ở giải chưa mở bán (công bố, nháp, đã hủy, bị ẩn). Không bịa biên lai.
// - Tên giải, tên tổ chức tự đặt (không gần giải có thật); giờ tròn theo giờ Việt Nam.
// - Chỉ ghi kết quả, check-in cho vé của chính tài khoản demo. Không ghi đè quyết định kiểm duyệt của Super Admin.
// - Thiếu --apply thì chỉ chạy thử: chỉ đọc, không ghi gì. Mọi kiểm tra (email, tổ chức, giải thuộc ai, mật khẩu, tài
//   khoản Super Admin) chạy xong trước lệnh ghi đầu tiên.
// - Chỉ dùng email @example.com, slug bắt đầu bằng demo-, tên giải và tên tổ chức có "(Demo)". Email hay slug demo đã
//   thuộc người khác thì dừng, không đụng dữ liệu của họ. Không tạo Super Admin.
// - Chạy lại không nhân đôi: từng phần tự kiểm "đã có chưa".
//
// Dùng (sao lưu Atlas trước, DEPLOYMENT.md mục 9):
//   node scripts/seedDemoPlatform.js [--apply]                              (database dev trong .env)
//   node --env-file=.env.atlas.local scripts/seedDemoPlatform.js [--apply]  (Atlas)
// Biến môi trường khi --apply: DEMO_PASSWORD (mật khẩu chung, ít nhất 12 ký tự), SEED_ADMIN_EMAIL và
// SEED_ADMIN_PASSWORD (tài khoản Super Admin có sẵn, để duyệt đơn ban tổ chức, ẩn một giải và trả lời phiếu hỗ trợ).
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const PASSWORD_MIN_LENGTH = 12;
const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;
const VN_OFFSET = 7 * HOUR;

// Mốc giờ tròn theo giờ Việt Nam: ngày thứ `days` tính từ hôm nay (âm là đã qua), lúc `clock` (HH:MM).
function vnAt(now, days, clock) {
  const [hours, minutes] = clock.split(':').map(Number);
  const local = new Date(now.getTime() + VN_OFFSET);
  const dayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(dayStart + days * DAY + (hours * 60 + minutes) * 60000 - VN_OFFSET);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Ngày sinh theo số tuổi so với hôm nay (lùi thêm 40 ngày để không rơi đúng sinh nhật).
function birthdayYearsAgo(years) {
  const date = new Date(Date.now() - 40 * DAY);
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

const account = (key, fullName, birthday, gender, club = '') => ({ key, email: `demo.${key}@example.com`, fullName, birthday, gender, club });
const ACCOUNTS = Object.freeze([
  account('btc.hanoi', 'Nguyễn Hoàng Long', '1988-03-14', 'Nam'),
  account('btc.saigon', 'Trần Mỹ Linh', '1990-07-22', 'Nữ'),
  account('ungvien', 'Lê Văn Phúc', '1992-05-02', 'Nam'),
  account('tuchoi', 'Võ Thị Hạnh', '1994-11-30', 'Nữ'),
  account('runner01', 'Phạm Quang Huy', '1995-02-11', 'Nam', 'CLB Chạy Bình Minh'),
  account('runner02', 'Đỗ Thu Trang', '1997-06-08', 'Nữ', 'CLB Chạy Bình Minh'),
  account('runner03', 'Hoàng Minh Tuấn', '1993-09-19', 'Nam'),
  account('runner04', 'Ngô Bảo Ngọc', '1999-12-03', 'Nữ'),
  account('runner05', 'Vũ Đức Anh', '1991-04-27', 'Nam', 'Nhịp Chạy Phương Nam'),
  account('runner06', 'Đặng Thảo Vy', '1998-08-15', 'Nữ'),
  account('runner07', 'Bùi Tiến Dũng', '1989-01-30', 'Nam'),
  account('runner08', 'Lý Hải Yến', '1996-10-05', 'Nữ'),
  account('runner09', 'Phan Gia Bảo', '2000-03-21', 'Nam'),
  account('runner10', 'Trịnh Khánh Linh', '1994-07-09', 'Nữ', 'Nhịp Chạy Phương Nam'),
  account('runner11', 'Mai Xuân Trường', '1987-11-12', 'Nam'),
  account('runner12', 'Hồ Ngọc Hân', '2001-05-26', 'Nữ'),
  // 17 tuổi: vào cộng đồng được nhưng chưa dùng AI (cổng 18). 14 tuổi: bị chặn hồ sơ cộng đồng và nhắn tin (cổng 16).
  account('teen17', 'Cao Gia Huy', birthdayYearsAgo(17), 'Nam'),
  account('teen14', 'Đặng Minh Khôi', birthdayYearsAgo(14), 'Nam'),
]);

// Đơn xin làm ban tổ chức và kết quả duyệt mong muốn.
const APPLICATIONS = Object.freeze([
  { owner: 'btc.hanoi', status: 'APPROVED', organizationName: 'CLB Chạy Bình Minh (Demo)', description: 'Câu lạc bộ chạy sáng ở Hà Nội, tổ chức giải cộng đồng miễn phí. Dữ liệu demo.' },
  { owner: 'btc.saigon', status: 'APPROVED', organizationName: 'Nhịp Chạy Phương Nam (Demo)', description: 'Nhóm chạy ở TP.HCM, hay tổ chức giải chạy đêm. Dữ liệu demo.' },
  { owner: 'ungvien', status: 'PENDING', organizationName: 'Nhóm Chạy Biên Hòa (Demo)', description: 'Muốn tổ chức giải 5K gây quỹ cho trường học. Dữ liệu demo.' },
  { owner: 'tuchoi', status: 'REJECTED', organizationName: 'Giải Chạy Thử Nghiệm (Demo)', description: 'Chưa có kế hoạch tổ chức cụ thể. Dữ liệu demo.',
    reason: 'Đơn chưa có thông tin ban tổ chức, địa điểm và giấy phép. Bạn bổ sung rồi gửi lại nhé.' },
]);

const ORGS = Object.freeze([
  { key: 'hanoi', owner: 'btc.hanoi', slug: 'demo-clb-chay-binh-minh', name: 'CLB Chạy Bình Minh (Demo)' },
  { key: 'saigon', owner: 'btc.saigon', slug: 'demo-nhip-chay-phuong-nam', name: 'Nhịp Chạy Phương Nam (Demo)' },
]);

const cat = (code, name, distance, price, quotaTotal) => ({ code, name, distance, price, quotaTotal });
// Mốc đăng ký và ngày chạy theo "now" lúc chạy (số ngày, âm là đã qua): mở đăng ký 09:00, đóng 23:59, chạy lúc `raceClock`.
const window = (start, end, race, raceClock = '05:00') => now => ({
  registrationStart: vnAt(now, start, '09:00'), registrationEnd: vnAt(now, end, '23:59'), raceDate: vnAt(now, race, raceClock),
});

// Mỗi giải: mốc ngày lúc dựng (open), trạng thái cuối và mốc ngày cuối (final). Giải cần vé thì dựng lúc còn mở đăng
// ký, đặt vé, rồi mới chuyển sang trạng thái và mốc ngày cuối (backend chỉ kiểm thứ tự các mốc). Giải đang mở thì mọi
// cự ly miễn phí; số suất cỡ giải cộng đồng. Giải đang mở chạy sớm nhất để đứng đầu trang chủ.
const EVENTS = Object.freeze([
  { slug: 'demo-dem-pho-10k-2026', name: 'Đêm Phố 10K 2026 (Demo)', org: 'saigon', city: 'TP. Hồ Chí Minh', venue: 'Phố đi bộ Nguyễn Huệ',
    open: window(-10, 7, 9, '19:30'), status: 'REGISTRATION_OPEN',
    categories: [cat('5K', '5K đêm', 5, 0, 40), cat('10K', '10K đêm', 10, 0, 60)],
    tickets: [['runner03', '5K'], ['runner05', '5K'], ['runner12', '5K'], ['runner10', '10K'], ['runner11', '10K']],
    volunteers: [['runner10', 'PENDING', 'VOLUNTEER'], ['runner11', 'APPROVED', 'CHECKIN'], ['runner12', 'REJECTED', 'WATER_STATION']],
    volunteerNote: { APPROVED: 'Hẹn bạn ở cổng A lúc 18 giờ 30.', REJECTED: 'Trạm nước đã đủ người. Hẹn bạn giải sau.' } },
  { slug: 'demo-nhip-cau-truong-tien-21k', name: 'Nhịp Cầu Trường Tiền 21K (Demo)', org: 'hanoi', city: 'Huế', venue: 'Cầu Trường Tiền',
    open: window(-10, 5, 16), status: 'REGISTRATION_CLOSED', final: window(-10, -1, 16),
    categories: [cat('10K', '10K', 10, 0, 30), cat('21K', 'Bán marathon 21K', 21, 0, 30)],
    tickets: [['runner01', '21K'], ['runner02', '10K'], ['runner04', '10K'], ['runner06', '21K'], ['runner08', '10K']],
    staff: [['Cổng A', 'CHECKIN'], ['Quầy race-kit', 'RACE_KIT']], checkin: ['runner01', 'runner02'], kit: ['runner01', 'runner02', 'runner04'] },
  { slug: 'demo-suong-som-ha-noi-10k-2027', name: 'Sương Sớm Hà Nội 10K 2027 (Demo)', org: 'hanoi', city: 'Hà Nội', venue: 'Đường Thanh Niên',
    open: window(-3, 30, 40), status: 'REGISTRATION_OPEN',
    categories: [cat('3K', 'Gia đình 3K', 3, 0, 60), cat('10K', '10K', 10, 0, 80), cat('21K', 'Bán marathon 21K', 21, 0, 50), cat('5K', '5K Thiện nguyện (giới hạn)', 5, 0, 3)],
    tickets: [['runner01', '3K'], ['runner02', '3K'], ['runner04', '3K'], ['runner05', '10K'], ['runner06', '10K'], ['runner11', '21K'],
      ['runner07', '5K'], ['runner08', '5K'], ['runner09', '5K']] },
  { slug: 'demo-bien-xanh-quy-nhon-10k', name: 'Biển Xanh Quy Nhơn 10K (Demo)', org: 'saigon', city: 'Quy Nhơn', venue: 'Đường Xuân Diệu ven biển',
    open: window(-1, 1, 2), status: 'COMPLETED', final: window(-40, -10, -7),
    categories: [cat('5K', '5K', 5, 0, 30), cat('10K', '10K', 10, 0, 30)],
    tickets: [['runner01', '10K'], ['runner02', '10K'], ['runner05', '10K'], ['runner06', '10K'], ['runner09', '10K'],
      ['runner03', '5K'], ['runner04', '5K'], ['runner07', '5K'], ['runner08', '5K'], ['runner10', '5K']],
    // Chip time viết tay: nam nữ ở cả hai cự ly, không tăng đều theo thứ tự đăng ký.
    results: { runner01: '0:48:12', runner02: '0:55:47', runner05: '0:44:58', runner06: '1:02:15', runner09: '0:51:30',
      runner03: '0:26:41', runner04: '0:31:09', runner07: '0:23:55', runner08: '0:29:33', runner10: '0:35:20' } },
  { slug: 'demo-rung-thong-da-lat-trail-2027', name: 'Rừng Thông Đà Lạt Trail 2027 (Demo)', org: 'hanoi', city: 'Đà Lạt', venue: 'Hồ Tuyền Lâm',
    open: window(20, 70, 98), status: 'PUBLISHED', categories: [cat('21K', 'Trail 21K', 21, 550000, 120), cat('42K', 'Trail 42K', 42, 850000, 60)] },
  { slug: 'demo-bo-ho-xuan-2027', name: 'Bờ Hồ Xuân 2027 (Demo)', org: 'hanoi', city: 'Hà Nội', venue: 'Hồ Hoàn Kiếm',
    open: window(30, 80, 100), status: 'DRAFT', categories: [cat('5K', '5K', 5, 100000, 100)] },
  { slug: 'demo-gio-bien-vung-tau-10k', name: 'Gió Biển Vũng Tàu 10K (Demo)', org: 'saigon', city: 'Vũng Tàu', venue: 'Bãi Sau',
    open: window(-5, 20, 30), status: 'CANCELLED', categories: [cat('10K', '10K', 10, 200000, 100)] },
  { slug: 'demo-can-gio-rung-ngap-man-half', name: 'Cần Giờ Rừng Ngập Mặn Half (Demo)', org: 'saigon', city: 'TP. Hồ Chí Minh', venue: 'Khu dự trữ sinh quyển Cần Giờ',
    open: window(10, 50, 60), status: 'PUBLISHED', categories: [cat('21K', 'Bán marathon 21K', 21, 400000, 150)],
    hidden: 'Ban tổ chức chưa gửi giấy phép tổ chức giải chạy trên đường công cộng (dữ liệu demo).' },
]);

// Hồ sơ cộng đồng (có đồng ý) cho vài người chạy, để /community có người đã chạy giải.
const COMMUNITY = Object.freeze([
  { runner: 'runner01', bio: 'Chạy sáng quanh hồ, đang tập cho bán marathon đầu tiên.' },
  { runner: 'runner02', bio: 'Thích chạy cùng nhóm, hay đi giải ở miền Trung.' },
  { runner: 'runner05', bio: 'Chạy đêm sau giờ làm, mục tiêu 10K dưới 45 phút.' },
  { runner: 'runner08', bio: 'Mới chạy được một năm, rất mê không khí ngày giải.' },
  { runner: 'runner10', bio: 'Chạy để giữ sức khỏe, thỉnh thoảng làm tình nguyện viên.' },
]);

const TICKETS = Object.freeze([
  { owner: 'runner01', subject: 'Đổi cự ly từ 3K sang 10K được không?', message: 'Mình lỡ đăng ký 3K ở giải Sương Sớm Hà Nội, giờ muốn chạy 10K thì làm thế nào ạ?', status: 'OPEN' },
  { owner: 'runner02', subject: 'Chưa nhận được email xác nhận vé', message: 'Mình đăng ký giải Nhịp Cầu Trường Tiền nhưng chưa thấy email nào gửi về.', status: 'CLOSED',
    reply: 'RunFurther chưa gửi email xác nhận. Vé và mã QR của bạn nằm trong tab Vé của tôi ở trang tài khoản.' },
]);

/** Ném lỗi nếu tài khoản demo không dùng tên miền example.com, hay giải demo không có slug demo- và chữ (Demo). */
function checkFixtures() {
  for (const { email } of ACCOUNTS) if (!/^[a-z0-9.]+@example\.com$/.test(email)) throw new Error(`Tài khoản demo phải dùng email @example.com: ${email}`);
  for (const item of [...EVENTS, ...ORGS]) if (!item.slug.startsWith('demo-') || !/\(Demo\)$/.test(item.name)) throw new Error(`Slug hay tên demo không đúng quy ước: ${item.slug}`);
}

/** Gọi REST API; gặp 429 thì chờ đúng Retry-After rồi gọi lại. */
function apiClient(base) {
  return async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await fetch(base + path, {
        method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { throw new Error(`${method} ${path} → ${response.status}: phản hồi không phải JSON.`); }
      if (response.status === 429) { await sleep((Number(response.headers.get('retry-after')) || 5) * 1000); continue; }
      if (!response.ok) throw Object.assign(new Error(`${method} ${path} → ${response.status}: ${data?.message || text}`), { status: response.status });
      return data;
    }
    throw new Error(`${method} ${path}: vẫn bị giới hạn tốc độ sau nhiều lần chờ.`);
  };
}

/**
 * Tạo (hoặc chỉ in kế hoạch) bộ dữ liệu sống. Dùng kết nối Mongoose đang mở để đọc; ghi qua API ở `base`.
 * @param {{ apply?: boolean, base: string, password?: string, adminEmail?: string, adminPassword?: string, now?: Date, log?: Function }} options
 * @returns {Promise<{ mode: 'DRY_RUN'|'APPLY', steps: { who: string, step: string, result: string }[] }>}
 *   result: 'sẽ tạo' (chạy thử, chưa có), 'tạo mới' (chạy thật vừa tạo hay vừa bổ sung), 'có sẵn'.
 */
async function seedDemoPlatform({ apply = false, base, password, adminEmail, adminPassword, now = new Date(), log = console.log } = {}) {
  // Nạp model khi gọi (CLI đã nạp server.js, test đã nạp app), để module không tự mở kết nối.
  const User = require('../src/backend/models/User');
  const Organization = require('../src/backend/models/Organization');
  const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
  const Event = require('../src/backend/models/Event');
  const EventCategory = require('../src/backend/models/EventCategory');
  const EventAccount = require('../src/backend/models/EventAccount');
  const Registration = require('../src/backend/models/Registration');
  const VolunteerApplication = require('../src/backend/models/VolunteerApplication');
  const SupportTicket = require('../src/backend/models/SupportTicket');
  const Booking = require('../src/backend/models/Booking');
  const CommunityProfile = require('../src/backend/models/CommunityProfile');
  const { PROFILE_CONSENT } = require('../src/lib/communityConsent.cjs');
  const call = apiClient(base);
  const steps = [];
  const record = (who, step, result) => { steps.push({ who, step, result }); log(`  ${who} · ${step}: ${result}`); };

  // ---- Kiểm tra trước khi ghi (chỉ đọc; đăng nhập không ghi gì vào DB) ----
  checkFixtures();
  let adminToken = null;
  if (apply) {
    if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) throw new Error(`Cần DEMO_PASSWORD dài ít nhất ${PASSWORD_MIN_LENGTH} ký tự để chạy --apply.`);
    if (!adminEmail || !adminPassword) throw new Error('Cần SEED_ADMIN_EMAIL và SEED_ADMIN_PASSWORD của một tài khoản Super Admin có sẵn để chạy --apply.');
    const login = await call('/auth/login', { method: 'POST', body: { email: adminEmail, password: adminPassword } }).catch(error => {
      throw new Error(`Không đăng nhập được tài khoản Super Admin: ${error.message}`);
    });
    if (login.user?.systemRole !== 'SUPER_ADMIN') throw new Error('SEED_ADMIN_EMAIL không phải tài khoản Super Admin.');
    adminToken = login.token;
  }
  const users = {};
  for (const item of ACCOUNTS) {
    const user = await User.findOne({ email: item.email }).select('+passwordHash').lean();
    if (user && apply && !(await bcrypt.compare(password, user.passwordHash || ''))) {
      throw new Error(`Email ${item.email} đã có tài khoản với mật khẩu khác DEMO_PASSWORD. Dừng, không đụng tài khoản này.`);
    }
    if (user && user.status !== 'ACTIVE') throw new Error(`Tài khoản ${item.email} không còn hoạt động. Dừng để người chạy xem lại.`);
    users[item.key] = user ? String(user._id) : null;
  }
  for (const org of ORGS) {
    const found = await Organization.findOne({ slug: org.slug }).select({ ownerId: 1, status: 1, expiresAt: 1 }).lean();
    if (found && String(found.ownerId) !== users[org.owner]) throw new Error(`Tổ chức ${org.slug} thuộc tài khoản khác. Dừng, không đụng tổ chức này.`);
    if (found && (found.status !== 'ACTIVE' || (found.expiresAt && found.expiresAt <= now))) throw new Error(`Tổ chức ${org.slug} không còn hoạt động. Dừng để người chạy xem lại.`);
  }
  for (const item of EVENTS) {
    const found = await Event.findOne({ slug: item.slug }).select({ createdBy: 1, moderation: 1 }).lean();
    const owner = users[ORGS.find(org => org.key === item.org).owner];
    if (found && String(found.createdBy) !== owner) throw new Error(`Giải ${item.slug} thuộc tài khoản khác. Dừng, không đụng giải này.`);
    // Super Admin thật đã ẩn hay tạm ngừng giải demo thì tôn trọng quyết định đó (chỉ giải "bị ẩn" của kịch bản được HIDDEN).
    const state = found?.moderation?.state || 'ACTIVE';
    if (found && state !== 'ACTIVE' && !(item.hidden && state === 'HIDDEN')) {
      throw new Error(`Giải ${item.slug} đang bị Super Admin ${state === 'SUSPENDED' ? 'tạm ngừng' : 'ẩn'}. Dừng, không ghi đè quyết định kiểm duyệt.`);
    }
  }

  // ---- Tài khoản: có rồi thì bỏ qua; token chỉ lấy khi cần ghi ----
  const tokens = {};
  const fixture = key => ACCOUNTS.find(item => item.key === key);
  async function tokenOf(key) {
    if (!tokens[key]) tokens[key] = (await call('/auth/login', { method: 'POST', body: { email: fixture(key).email, password } })).token;
    return tokens[key];
  }
  for (const item of ACCOUNTS) {
    if (users[item.key]) { record(item.fullName, 'tài khoản', 'có sẵn'); continue; }
    if (!apply) { record(item.fullName, 'tài khoản', 'sẽ tạo'); continue; }
    const created = await call('/auth/register', { method: 'POST', body: {
      email: item.email, password, fullName: item.fullName,
      profile: { gender: item.gender, birthday: item.birthday, nationality: 'Việt Nam', shirtSize: 'M', ...(item.club ? { club: item.club } : {}) },
    } });
    users[item.key] = String(created.user._id || created.user.id);
    tokens[item.key] = created.token;
    record(item.fullName, 'tài khoản', 'tạo mới');
  }
  if (!apply) {
    for (const item of APPLICATIONS) record(fixture(item.owner).fullName, 'đơn ban tổ chức', 'sẽ tạo');
    for (const org of ORGS) record(org.name, 'tổ chức', (await Organization.exists({ slug: org.slug })) ? 'có sẵn' : 'sẽ tạo');
    for (const item of EVENTS) record(item.name, 'giải', (await Event.exists({ slug: item.slug })) ? 'có sẵn' : 'sẽ tạo');
    for (const item of TICKETS) record(fixture(item.owner).fullName, 'phiếu hỗ trợ', 'sẽ tạo');
    for (const item of COMMUNITY) record(fixture(item.runner).fullName, 'hồ sơ cộng đồng', 'sẽ tạo');
    return { mode: 'DRY_RUN', steps };
  }

  // ---- Đơn xin làm ban tổ chức ----
  for (const item of APPLICATIONS) {
    const who = fixture(item.owner).fullName;
    let application = await OrganizerApplication.findOne({ userId: users[item.owner] }).lean();
    if (application?.status === item.status) { record(who, 'đơn ban tổ chức', 'có sẵn'); continue; }
    // Đơn đã được duyệt thật (ví dụ Super Admin duyệt đơn đang chờ) thì không kéo ngược về; chỉ báo lệch.
    if (application?.status === 'APPROVED') { record(who, 'đơn ban tổ chức', 'khác kịch bản'); continue; }
    if (!application || application.status === 'REJECTED') {
      application = (await call('/admin/organizer-access', { method: 'POST', token: await tokenOf(item.owner), body: {
        organizationName: item.organizationName, phone: '0000000000', description: item.description,
      } })).application;
    }
    if (item.status !== 'PENDING' && application.status === 'PENDING') {
      await call(`/admin/platform/applications/${application._id}/review`, { method: 'POST', token: adminToken, body: {
        status: item.status, reason: item.reason || 'Hồ sơ ban tổ chức đầy đủ (dữ liệu demo).',
      } });
    }
    record(who, 'đơn ban tổ chức', 'tạo mới');
  }

  // ---- Tổ chức ----
  const orgIds = {};
  for (const org of ORGS) {
    const found = await Organization.findOne({ slug: org.slug }).lean();
    if (found) { orgIds[org.key] = String(found._id); record(org.name, 'tổ chức', 'có sẵn'); continue; }
    const created = await call('/organizations', { method: 'POST', token: await tokenOf(org.owner), body: { name: org.name, slug: org.slug, type: 'ENTERPRISE' } });
    orgIds[org.key] = String((created.organization || created)._id);
    record(org.name, 'tổ chức', 'tạo mới');
  }

  // ---- Giải ----
  for (const item of EVENTS) {
    const ownerKey = ORGS.find(org => org.key === item.org).owner;
    const owner = { token: await tokenOf(ownerKey) };
    let changed = false;
    let event = await Event.findOne({ slug: item.slug }).lean();
    if (!event) {
      event = (await call('/admin/events', { method: 'POST', token: owner.token, body: {
        slug: item.slug, name: item.name, organizerId: orgIds[item.org], dateInfo: item.open(now), location: { city: item.city, venue: item.venue },
      } })).event;
      changed = true;
    }
    const id = String(event._id);
    const patch = body => call(`/admin/events/${id}`, { method: 'PATCH', token: owner.token, body });

    const categories = {};
    for (const category of item.categories) {
      let found = await EventCategory.findOne({ eventId: id, code: category.code }).lean();
      if (!found) { found = (await call(`/admin/events/${id}/categories`, { method: 'POST', token: owner.token, body: category })).category; changed = true; }
      categories[category.code] = String(found._id);
    }

    // Vé: "đã có" theo đơn đã thanh toán của người chạy demo (Booking giữ người mua gốc kể cả khi vé đã chuyển nhượng
    // qua chợ BIB). Chỉ đặt được khi giải đang mở và còn trong khung giờ, nên mở lại với mốc ngày lúc dựng nếu cần.
    const missing = [];
    for (const [runner, code] of item.tickets || []) {
      if (!(await Booking.exists({ eventId: id, userId: users[runner], status: 'PAID' }))) missing.push([runner, code]);
    }
    if (missing.length) {
      const current = await Event.findById(id).lean();
      const { registrationStart, registrationEnd } = current.dateInfo || {};
      const openNow = current.status === 'REGISTRATION_OPEN' && new Date(registrationStart) <= now && new Date(registrationEnd) > now;
      if (!openNow) await patch({ status: 'REGISTRATION_OPEN', dateInfo: item.open(now) });
      for (const [runner, code] of missing) {
        const person = fixture(runner);
        const token = await tokenOf(runner);
        const hold = await call('/bookings/hold', { method: 'POST', token, body: {
          eventId: id, categoryId: categories[code], paymentMethod: 'WALLET',
          runnerInfo: { fullName: person.fullName, email: person.email, phone: '0000000000', birthday: person.birthday, nationality: 'Việt Nam', gender: person.gender, shirtSize: 'M' },
        } });
        await call(`/bookings/${hold.booking._id}/confirm`, { method: 'POST', token, body: { paymentMethod: 'WALLET' } });
      }
      changed = true;
    }

    // Nhân sự, check-in, phát race-kit (mã đăng nhập của nhân sự đọc từ DB, không in ra).
    for (const [employeeName, accountType] of item.staff || []) {
      if (!(await EventAccount.exists({ eventId: id, accountType, status: 'ACTIVE' }))) {
        await call(`/admin/events/${id}/staff`, { method: 'POST', token: owner.token, body: { employeeName, accountType, locationName: employeeName } });
        changed = true;
      }
    }
    for (const [list, accountType, field, route] of [[item.checkin, 'CHECKIN', 'hasCheckedIn', 'checkin'], [item.kit, 'RACE_KIT', 'raceKitIssued', 'race-kit']]) {
      if (!list?.length) continue;
      const staff = await EventAccount.findOne({ eventId: id, accountType, status: 'ACTIVE' }).lean();
      for (const runner of list) {
        // Vé đã chuyển nhượng sang người khác thì không còn của người chạy demo: bỏ qua, không check-in vé người khác.
        const registration = await Registration.findOne({ eventId: id, userId: users[runner] }).lean();
        if (!registration || registration.logistics?.[field]) continue;
        await call(`/staff/events/${id}/${route}`, { method: 'POST', headers: { 'x-login-code': staff.loginCode }, body: { registrationId: String(registration._id) } });
        changed = true;
      }
    }

    // Tình nguyện viên: nộp đơn bằng tài khoản người chạy, chủ giải duyệt hoặc từ chối.
    for (const [runner, status, role] of item.volunteers || []) {
      const person = fixture(runner);
      let application = await VolunteerApplication.findOne({ eventId: id, 'applicant.email': person.email }).lean();
      if (!application) {
        application = (await call(`/staff/events/${id}/volunteers/apply`, { method: 'POST', token: await tokenOf(runner), body: {
          applicant: { fullName: person.fullName, email: person.email, phone: '0000000000' }, desiredRole: role,
        } })).application;
        changed = true;
      }
      if (status !== 'PENDING' && application.status === 'PENDING') {
        await call(`/admin/events/${id}/volunteers/${application._id}/review`, { method: 'POST', token: owner.token, body: {
          status, assignedRole: role, reviewNote: item.volunteerNote?.[status] || '',
        } });
        changed = true;
      }
    }

    // Trạng thái và mốc ngày cuối.
    const current = await Event.findById(id).lean();
    const finalDates = item.final ? item.final(now) : null;
    const datesDiffer = finalDates && ['registrationStart', 'registrationEnd', 'raceDate']
      .some(key => Math.abs(new Date(current.dateInfo[key]) - finalDates[key]) > DAY);
    if (current.status !== item.status || datesDiffer) {
      await patch({ status: item.status, ...(datesDiffer ? { dateInfo: finalDates } : {}) });
      changed = true;
    }

    // Kết quả của giải đã chạy xong: chỉ cho vé của chính người chạy demo (không bao giờ ghi vào vé người thật).
    for (const [runner, time] of Object.entries(item.results || {})) {
      const registration = await Registration.findOne({ eventId: id, userId: users[runner] }).lean();
      if (!registration || registration.finishResult?.chipTime) continue;
      await call(`/admin/events/${id}/registrations/${registration._id}/result`, { method: 'PUT', token: owner.token, body: { chipTime: time } });
      changed = true;
    }

    // Giải bị Super Admin ẩn, có lý do và lịch sử kiểm duyệt.
    // Chỉ ẩn khi giải đang hiển thị bình thường; giải đã có quyết định kiểm duyệt khác thì kiểm tra trước đã dừng.
    if (item.hidden && ((await Event.findById(id).lean()).moderation?.state || 'ACTIVE') === 'ACTIVE') {
      await call(`/admin/platform/events/${id}/moderation`, { method: 'POST', token: adminToken, body: { action: 'HIDDEN', reason: item.hidden } });
      changed = true;
    }
    record(item.name, 'giải', changed ? 'tạo mới' : 'có sẵn');
  }

  // ---- Phiếu hỗ trợ: một đang mở, một đã có trả lời và đóng ----
  for (const item of TICKETS) {
    const who = fixture(item.owner).fullName;
    let ticket = await SupportTicket.findOne({ userId: users[item.owner], subject: item.subject }).lean();
    let changed = false;
    if (!ticket) {
      ticket = (await call('/support/tickets', { method: 'POST', token: await tokenOf(item.owner), body: { subject: item.subject, message: item.message } })).ticket;
      changed = true;
    }
    if (item.status === 'CLOSED' && ticket.status !== 'CLOSED') {
      if (!ticket.messages?.some(message => message.role !== 'customer')) {
        await call(`/support/admin/tickets/${ticket._id}/messages`, { method: 'POST', token: adminToken, body: { message: item.reply } });
      }
      await call(`/support/admin/tickets/${ticket._id}`, { method: 'PATCH', token: adminToken, body: { status: 'CLOSED' } });
      changed = true;
    }
    record(who, 'phiếu hỗ trợ', changed ? 'tạo mới' : 'có sẵn');
  }
  // ---- Hồ sơ cộng đồng (có đồng ý theo đúng phiên bản hiện hành) ----
  for (const item of COMMUNITY) {
    const who = fixture(item.runner).fullName;
    if (await CommunityProfile.exists({ userId: users[item.runner] })) { record(who, 'hồ sơ cộng đồng', 'có sẵn'); continue; }
    await call('/community/me', { method: 'PUT', token: await tokenOf(item.runner), body: {
      consentVersion: PROFILE_CONSENT.version, bio: item.bio, showClub: Boolean(fixture(item.runner).club), showResults: true,
    } });
    record(who, 'hồ sơ cộng đồng', 'tạo mới');
  }
  return { mode: 'APPLY', steps };
}

if (require.main === module) {
  require('dotenv').config();
  const apply = process.argv.includes('--apply');
  // Token chỉ dùng trong tiến trình này (app chạy ngay trong script), nên không có JWT_SECRET thì sinh tạm một khóa.
  process.env.JWT_SECRET ||= crypto.randomBytes(32).toString('hex');
  const { app } = require('../src/backend/server');
  const { describeTarget } = require('./seedSupportKnowledge');
  let server;
  (async () => {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
    // Tắt tự tạo collection và index: lần chạy thử không được ghi gì, kể cả cấu trúc.
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
    const target = describeTarget(process.env.MONGODB_URI, mongoose.connection.db.databaseName);
    console.log(`${apply ? 'APPLY' : 'DRY_RUN'} trên database "${target.database}" (${target.hosts})`);
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    await seedDemoPlatform({
      apply, base: `http://127.0.0.1:${server.address().port}/api`,
      password: process.env.DEMO_PASSWORD, adminEmail: process.env.SEED_ADMIN_EMAIL, adminPassword: process.env.SEED_ADMIN_PASSWORD,
    });
    if (!apply) console.log('Chưa ghi gì. Xem đúng database và host, rồi chạy lại với --apply.');
  })().catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(async () => { if (server) await new Promise(resolve => server.close(resolve)); await mongoose.disconnect(); });
}

module.exports = { seedDemoPlatform, ACCOUNTS, EVENTS, ORGS, APPLICATIONS, COMMUNITY, vnAt };
