// Bộ dữ liệu sống cho cả nền tảng (P16 giai đoạn 2): hai ban tổ chức, tám giải ở đủ các trạng thái (đang mở có cự ly
// kín suất, đã đóng có check-in và phát kit, đã chạy xong có kết quả, sắp mở, nháp, đã hủy, bị Super Admin ẩn), người
// chạy có vé, tình nguyện viên, đơn xin làm ban tổ chức đang chờ và bị từ chối, phiếu hỗ trợ, hồ sơ cộng đồng và bài
// đăng trên bảng tin (có lượt thích và một báo cáo đang chờ Super Admin xử lý).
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
// - Chỉ dùng email @example.com và slug bắt đầu bằng demo- (dấu hiệu để nhận ra và gỡ dữ liệu demo; tên hiển thị không
//   ghi "Demo" theo quyết định 30-11). Email hay slug demo đã thuộc người khác thì dừng. Không tạo Super Admin.
// - Chạy lại không nhân đôi: từng phần tự kiểm "đã có chưa".
//
// Chỉ dùng DB dev trên máy; rào kết nối chạy trước mọi lần kết nối và mọi thao tác của seed.
//   node scripts/seedDemoPlatform.js [--apply]                              (database dev trong .env)
// Biến môi trường khi --apply: DEMO_PASSWORD (mật khẩu chung, ít nhất 12 ký tự), SEED_ADMIN_EMAIL và
// SEED_ADMIN_PASSWORD (tài khoản Super Admin có sẵn, để duyệt đơn ban tổ chức, ẩn một giải và trả lời phiếu hỗ trợ).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const PASSWORD_MIN_LENGTH = 12;
const { DEMO_BANNERS } = require('../src/lib/imageCredits.cjs');
const bannerPath = slug => path.join(__dirname, 'demo-assets', slug + '.webp');
// Trạng thái cổng nhân sự nhận phát kit/check-in (khớp operatingStatuses của backend).
const { canChangeEventStatus } = require('../src/lib/eventStatus.cjs');
const OPERATING_STATUSES = Object.freeze(['PUBLISHED', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED']);
const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;

function assertDemoDevUri(uri) {
  const refusal = () => { throw new Error('Chỉ cho phép host 127.0.0.1 hoặc localhost và DB runfurther_dev.'); };
  if (typeof uri !== 'string' || /\s/.test(uri) || !/^mongodb:\/\/(?:[^@/?#]+@)?(?:127\.0\.0\.1|localhost)(?::[0-9]+)?\/runfurther_dev(?:\?[^#]*)?$/.test(uri)) refusal();
  let parsed;
  try { parsed = new URL(uri); } catch { refusal(); }
  const allowed = new Set(['replicaset', 'authsource', 'authmechanism', 'directconnection', 'retrywrites', 'w']);
  for (const key of parsed.searchParams.keys()) if (!allowed.has(key.toLowerCase())) refusal();
}

async function connectDemoDatabase(uri, { connect = mongoose.connect.bind(mongoose) } = {}) {
  assertDemoDevUri(uri);
  // Tắt tự tạo collection và index để chạy thử không có cả lệnh ghi cấu trúc.
  return connect(uri, { autoIndex: false, autoCreate: false });
}

function demoEventContent(item, raceDate) {
  const clock = new Date(new Date(raceDate).getTime() + 7 * HOUR).toISOString().slice(11, 16);
  return {
    description: `${item.name} đưa người chạy khám phá ${item.city}.\nCùng nhau tận hưởng đường chạy và về đích an toàn.`,
    schedule: [{ time: clock, label: 'Xuất phát các cự ly' }],
    kitPickup: { place: `${item.venue}, ${item.city}`, from: vnAt(new Date(raceDate), -1, '08:00').toISOString(), to: vnAt(new Date(raceDate), -1, '17:00').toISOString(), note: 'Mang giấy tờ tùy thân và mã vé.\nNhận kit trước ngày thi đấu.' },
    benefits: ['Áo chạy của giải', 'Huy chương hoàn thành', 'Nước uống trên đường chạy'],
    addons: [{ code: 'photoPackage', name: 'Gói ảnh cá nhân', price: 230000, enabled: true }, { code: 'pastaParty', name: 'Tiệc Pasta Party', price: 120000, enabled: false }],
  };
}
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
  { owner: 'btc.hanoi', status: 'APPROVED', organizationName: 'CLB Chạy Bình Minh', description: 'Câu lạc bộ chạy ở Hà Nội, tổ chức giải đường phố và giải trail.' },
  { owner: 'btc.saigon', status: 'APPROVED', organizationName: 'Nhịp Chạy Phương Nam', description: 'Nhóm chạy ở TP.HCM, hay tổ chức giải chạy đêm.' },
  { owner: 'ungvien', status: 'PENDING', organizationName: 'Nhóm Chạy Biên Hòa', description: 'Muốn tổ chức giải 5K gây quỹ cho trường học.' },
  { owner: 'tuchoi', status: 'REJECTED', organizationName: 'Giải Chạy Thử Nghiệm', description: 'Chưa có kế hoạch tổ chức cụ thể.',
    reason: 'Đơn chưa có thông tin ban tổ chức, địa điểm và giấy phép. Bạn bổ sung rồi gửi lại nhé.' },
]);

const ORGS = Object.freeze([
  { key: 'hanoi', owner: 'btc.hanoi', slug: 'demo-clb-chay-binh-minh', name: 'CLB Chạy Bình Minh' },
  { key: 'saigon', owner: 'btc.saigon', slug: 'demo-nhip-chay-phuong-nam', name: 'Nhịp Chạy Phương Nam' },
]);

// Tuổi tối thiểu và giờ giới hạn theo cự ly, như giải cộng đồng thật (backend kiểm tuổi lúc giữ chỗ).
function rulesFor(distance) {
  if (distance <= 3) return { minAge: 7, cutOffTimeMinutes: 45 };
  if (distance <= 5) return { minAge: 10, cutOffTimeMinutes: 60 };
  if (distance <= 10) return { minAge: 14, cutOffTimeMinutes: 100 };
  if (distance <= 21) return { minAge: 16, cutOffTimeMinutes: 210 };
  return { minAge: 18, cutOffTimeMinutes: 480 };
}
const cat = (code, name, distance, price, quotaTotal) => ({ code, name, distance, price, quotaTotal, rules: rulesFor(distance) });

// Số ngày tới thứ `weekday` (giờ Việt Nam; 0 = Chủ nhật, 6 = thứ Bảy) gần nhất mà cách hôm nay ít nhất `minDays`;
// `minDays` âm thì lùi về quá khứ, lấy ngày gần nhất đã qua ít nhất |minDays| ngày.
function weekdayOffset(now, minDays, weekday) {
  const today = new Date(now.getTime() + VN_OFFSET).getUTCDay();
  const step = minDays >= 0 ? 1 : -1;
  let days = minDays;
  while ((((today + days) % 7) + 7) % 7 !== weekday) days += step;
  return days;
}
// Lịch một giải: ngày chạy là thứ `weekday` (mặc định Chủ nhật) đầu tiên sau ít nhất `raceAfter` ngày, lúc `clock`;
// mở đăng ký 09:00 ngày `open` (tính từ hôm nay); đóng 23:59, `closeBefore` ngày trước ngày chạy.
const plan = ({ open, closeBefore, raceAfter, weekday = 0, clock = '05:00' }) => now => {
  const race = weekdayOffset(now, raceAfter, weekday);
  return { registrationStart: vnAt(now, open, '09:00'), registrationEnd: vnAt(now, race - closeBefore, '23:59'), raceDate: vnAt(now, race, clock) };
};

// Mỗi giải: mốc ngày lúc dựng (open), trạng thái cuối và mốc ngày cuối (final). Giải cần vé thì dựng lúc còn mở đăng
// ký, đặt vé, phát kit, rồi mới chuyển sang trạng thái và mốc ngày cuối (backend chỉ kiểm thứ tự các mốc). Giải đang mở
// thì mọi cự ly miễn phí. Tình nguyện viên là người không có vé ở giải đó. Check-in làm sáng ngày chạy, nên giải sắp
// chạy chỉ mới phát kit (check-in để demo trực tiếp).
const EVENTS = Object.freeze([
  { slug: 'demo-dem-pho-10k-2026', name: 'Đêm Phố 10K 2026', org: 'saigon', city: 'TP. Hồ Chí Minh', venue: 'Khu đô thị Sala, Thủ Thiêm',
    open: plan({ open: -10, closeBefore: 3, raceAfter: 7, weekday: 6, clock: '19:30' }), status: 'REGISTRATION_OPEN',
    categories: [cat('5K', '5K đêm', 5, 0, 40), cat('10K', '10K đêm', 10, 0, 60)],
    tickets: [['runner03', '5K'], ['runner05', '5K'], ['runner12', '5K'], ['runner07', '10K'], ['runner11', '10K']],
    volunteers: [['runner10', 'PENDING', 'VOLUNTEER'], ['runner08', 'APPROVED', 'CHECKIN'], ['runner06', 'REJECTED', 'WATER_STATION']],
    volunteerNote: { APPROVED: 'Hẹn bạn ở cổng A lúc 17 giờ 30.', REJECTED: 'Trạm nước đã đủ người. Hẹn bạn giải sau.' } },
  { slug: 'demo-nhip-cau-truong-tien-21k', name: 'Nhịp Cầu Trường Tiền 21K', org: 'hanoi', city: 'Huế', venue: 'Cầu Trường Tiền',
    open: plan({ open: -20, closeBefore: 1, raceAfter: 2 }), status: 'REGISTRATION_CLOSED',
    final: now => ({ ...plan({ open: -40, closeBefore: 7, raceAfter: 2 })(now), registrationEnd: vnAt(now, -1, '23:59') }),
    categories: [cat('10K', '10K', 10, 0, 30), cat('21K', 'Bán marathon 21K', 21, 0, 30)],
    tickets: [['runner01', '21K'], ['runner02', '10K'], ['runner04', '10K'], ['runner06', '21K'], ['runner08', '10K']],
    staff: [['Cổng A', 'CHECKIN'], ['Quầy race-kit', 'RACE_KIT']], kit: ['runner01', 'runner02', 'runner04'] },
  { slug: 'demo-suong-som-ha-noi-10k-2027', name: 'Sương Sớm Hà Nội Run 2027', org: 'hanoi', city: 'Hà Nội', venue: 'Hồ Tây (xuất phát đường Thanh Niên)',
    open: plan({ open: -3, closeBefore: 10, raceAfter: 40 }), status: 'REGISTRATION_OPEN',
    categories: [cat('3K', 'Gia đình 3K', 3, 0, 60), cat('10K', '10K', 10, 0, 80), cat('21K', 'Bán marathon 21K', 21, 0, 50), cat('5K', '5K Suất mời CLB', 5, 0, 3)],
    tickets: [['runner01', '3K'], ['runner02', '3K'], ['runner04', '3K'], ['runner05', '10K'], ['runner06', '10K'], ['runner11', '21K'],
      ['runner07', '5K'], ['runner08', '5K'], ['runner09', '5K']] },
  { slug: 'demo-bien-xanh-quy-nhon-10k', name: 'Biển Xanh Quy Nhơn 10K', org: 'saigon', city: 'Quy Nhơn', venue: 'Đường Xuân Diệu ven biển',
    open: plan({ open: -1, closeBefore: 1, raceAfter: 2 }), status: 'COMPLETED', final: plan({ open: -45, closeBefore: 5, raceAfter: -7 }),
    categories: [cat('5K', '5K', 5, 0, 30), cat('10K', '10K', 10, 0, 30)],
    tickets: [['runner01', '10K'], ['runner02', '10K'], ['runner05', '10K'], ['runner06', '10K'], ['runner09', '10K'],
      ['runner03', '5K'], ['runner04', '5K'], ['runner07', '5K'], ['runner08', '5K'], ['runner10', '5K']],
    staff: [['Cổng xuất phát', 'CHECKIN'], ['Quầy race-kit', 'RACE_KIT']],
    // runner10 nhận kit nhưng không xuất phát (DNS): không check-in, không có kết quả.
    kit: ['runner01', 'runner02', 'runner05', 'runner06', 'runner09', 'runner03', 'runner04', 'runner07', 'runner08', 'runner10'],
    checkin: ['runner01', 'runner02', 'runner05', 'runner06', 'runner09', 'runner03', 'runner04', 'runner07', 'runner08'],
    // Chip time viết tay: nam nữ ở cả hai cự ly, không tăng đều theo thứ tự đăng ký.
    results: { runner01: '0:48:12', runner02: '0:55:47', runner05: '0:44:58', runner06: '1:02:15', runner09: '0:51:30',
      runner03: '0:26:41', runner04: '0:31:09', runner07: '0:23:55', runner08: '0:29:33' } },
  { slug: 'demo-rung-thong-da-lat-trail-2027', name: 'Rừng Thông Đà Lạt Trail 2027', org: 'hanoi', city: 'Đà Lạt', venue: 'Hồ Tuyền Lâm',
    open: plan({ open: 20, closeBefore: 28, raceAfter: 98 }), status: 'PUBLISHED',
    categories: [cat('21K', 'Trail 21K', 21, 550000, 120), cat('42K', 'Trail 42K', 42, 850000, 60)] },
  { slug: 'demo-bo-ho-xuan-2027', name: 'Bờ Hồ Xuân 2027', org: 'hanoi', city: 'Hà Nội', venue: 'Hồ Hoàn Kiếm',
    open: plan({ open: 30, closeBefore: 7, raceAfter: 100 }), status: 'DRAFT', categories: [cat('5K', '5K', 5, 100000, 100)] },
  { slug: 'demo-gio-bien-vung-tau-10k', name: 'Gió Biển Vũng Tàu 10K', org: 'saigon', city: 'Vũng Tàu', venue: 'Bãi Sau',
    open: plan({ open: -5, closeBefore: 7, raceAfter: 30 }), status: 'CANCELLED', categories: [cat('10K', '10K', 10, 200000, 100)] },
  { slug: 'demo-can-gio-rung-ngap-man-half', name: 'Cần Giờ Rừng Ngập Mặn Half Marathon', org: 'saigon', city: 'TP. Hồ Chí Minh', venue: 'Khu dự trữ sinh quyển Cần Giờ',
    open: plan({ open: 10, closeBefore: 10, raceAfter: 60 }), status: 'PUBLISHED', categories: [cat('21K', 'Bán marathon 21K', 21, 400000, 150)],
    hidden: 'Ban tổ chức chưa gửi giấy phép tổ chức giải chạy trên đường công cộng.' },
]);

// Hồ sơ cộng đồng (có đồng ý) cho vài người chạy, để /community có người đã chạy giải.
const COMMUNITY = Object.freeze([
  { runner: 'runner01', bio: 'Chạy sáng quanh hồ, đang tập cho bán marathon đầu tiên.' },
  { runner: 'runner02', bio: 'Thích chạy cùng nhóm, hay đi giải ở miền Trung.' },
  { runner: 'runner05', bio: 'Vừa chạy 10K 44:58 ở Quy Nhơn, mục tiêu tiếp theo là dưới 42 phút.' },
  { runner: 'runner08', bio: 'Mới chạy được một năm, rất mê không khí ngày giải.' },
  { runner: 'runner10', bio: 'Chạy để giữ sức khỏe, thỉnh thoảng làm tình nguyện viên.' },
]);

// Bài trên bảng tin cộng đồng (P21), chỉ của người đã bật hồ sơ ở COMMUNITY. `likes`: ai thích bài; `report`: một người
// báo cáo bài này, để hàng chờ /admin/posts có việc khi demo. Bài viết theo thứ tự cũ đến mới.
const POSTS = Object.freeze([
  { runner: 'runner05', text: 'Vừa về đích 10K ở Quy Nhơn với 44:58. Gió biển ngược chiều ở km 7 mà vẫn kịp tăng tốc cuối. Cảm ơn các bạn tình nguyện viên trạm nước!', likes: ['runner01', 'runner02', 'runner08'] },
  { runner: 'runner01', text: 'Tuần này tập 4 buổi: 2 buổi chạy nhẹ 6 km, 1 buổi tempo 8 km, chủ nhật chạy dài 16 km. Còn 6 tuần nữa tới bán marathon đầu tiên.', likes: ['runner05', 'runner10'] },
  { runner: 'runner08', text: 'Người mới hỏi chút: chạy dài cuối tuần thì nên ăn sáng trước bao lâu ạ? Mình hay bị đau hông sườn ở km 5.', likes: ['runner02'] },
  { runner: 'runner02', text: 'Trả lời bạn hỏi đau hông sườn: mình ăn nhẹ trước 1,5–2 tiếng và chạy chậm 10 phút đầu thì đỡ hẳn. Thở đều bằng bụng cũng giúp nhiều.', likes: ['runner08', 'runner01'] },
  { runner: 'runner10', text: 'Sáng chủ nhật ai ở Hà Nội chạy cùng vòng hồ không? Xuất phát 5 giờ 30, pace 6:30, chạy 10 km rồi đi ăn phở.', likes: ['runner01'] },
  { runner: 'runner01', text: 'Đổi giày mới sau 600 km, chân nhẹ hẳn. Mọi người thường dùng một đôi bao nhiêu km thì thay?', likes: [] },
  { runner: 'runner05', text: 'Bài tập yêu thích trước giải: 6 × 400 m nhanh, nghỉ 200 m chạy bộ. Làm 10 ngày trước giải rồi giảm dần khối lượng.', likes: ['runner10'] },
  { runner: 'runner02', text: 'Cần nhượng gấp 2 vé 21K, giá rẻ hơn ban tổ chức, ai cần nhắn riêng mình, chuyển khoản trước giữ vé nhé.', likes: [], report: { by: 'runner05', reason: 'SCAM', note: 'Đòi chuyển khoản trước, không qua mục chuyển nhượng vé của web.' } },
  { runner: 'runner08', text: 'Lần đầu làm tình nguyện viên phát race kit, vui hơn mình tưởng. Ai cũng cười khi nhận áo.', likes: ['runner10', 'runner05', 'runner02'] },
  { runner: 'runner10', text: 'Nhắc nhẹ mọi người: trời lạnh vẫn phải uống nước đủ khi chạy dài. Mình mang theo 2 chai nhỏ cho 15 km.', likes: ['runner08'] },
]);

// P27: bình luận dưới bài (post là vị trí trong POSTS), quan hệ theo dõi [người theo dõi, người được theo dõi], và vài bài
// trong diễn đàn của một giải đang mở đăng ký.
const COMMENTS = Object.freeze([
  { post: 0, runner: 'runner01', text: 'Chúc mừng anh! Gió ngược mà vẫn sub 45 thì quá đỉnh.' },
  { post: 0, runner: 'runner08', text: 'Trạm nước km 6 năm nay làm tốt thật.' },
  { post: 2, runner: 'runner05', text: 'Bạn thử ăn trước 2 tiếng, và chạy chậm 10 phút đầu xem sao.' },
  { post: 4, runner: 'runner02', text: 'Mình đi! Hẹn ở cổng Thanh Niên nhé.' },
  { post: 4, runner: 'runner08', text: 'Pace 6:30 hợp với mình, cho mình đi cùng.' },
  { post: 5, runner: 'runner10', text: 'Mình thay sau khoảng 700 km, khi đế bắt đầu mòn lệch.' },
]);
const FOLLOWS = Object.freeze([
  ['runner01', 'runner05'], ['runner08', 'runner05'], ['runner02', 'runner01'], ['runner10', 'runner08'], ['runner05', 'runner02'],
]);
const FORUM = Object.freeze({
  event: 'demo-dem-pho-10k-2026',
  posts: [
    { runner: 'runner02', text: 'Ai ở Quận 7 đi chung Grab tới Sala không? Mình định tới sớm 45 phút để khởi động.' },
    { runner: 'runner05', text: 'Lần đầu chạy đêm: nhớ mang đèn đeo trán nhỏ, đoạn ven sông khá tối.' },
    { runner: 'runner10', text: 'Mình chưa có vé, ai không đi được thì nhượng lại qua mục chuyển nhượng vé trên web giúp mình với.' },
  ],
});

const TICKETS = Object.freeze([
  { owner: 'runner01', subject: 'Đổi cự ly từ 3K sang 10K được không?', message: 'Mình lỡ đăng ký 3K ở giải Sương Sớm Hà Nội, giờ muốn chạy 10K thì làm thế nào ạ?', status: 'OPEN' },
  { owner: 'runner02', subject: 'Chưa nhận được email xác nhận vé', message: 'Mình đăng ký giải Nhịp Cầu Trường Tiền nhưng chưa thấy email nào gửi về.', status: 'CLOSED',
    reply: 'Vé điện tử và mã QR luôn nằm trong mục Vé của tôi ở trang tài khoản. Email xác nhận sẽ có ở bản cập nhật sau.' },
]);

/** Ném lỗi nếu tài khoản demo không dùng tên miền example.com, hay giải và tổ chức demo không có slug demo-. */
function checkFixtures() {
  const withProfile = new Set(COMMUNITY.map(item => item.runner));
  for (const item of POSTS) {
    for (const key of [item.runner, ...(item.likes ?? []), ...(item.report ? [item.report.by] : [])]) {
      if (!withProfile.has(key)) throw new Error(`Bài cộng đồng dùng ${key}, người chưa có trong COMMUNITY.`);
    }
    if (item.text.length > 500) throw new Error(`Bài của ${item.runner} dài quá 500 ký tự.`);
  }
  const used = [...COMMENTS.map(item => item.runner), ...FOLLOWS.flat(), ...FORUM.posts.map(item => item.runner)];
  for (const key of used) if (!withProfile.has(key)) throw new Error(`Dữ liệu cộng đồng dùng ${key}, người chưa có trong COMMUNITY.`);
  for (const item of COMMENTS) if (!POSTS[item.post]) throw new Error(`Bình luận trỏ tới bài số ${item.post} không có.`);
  if (!EVENTS.some(item => item.slug === FORUM.event)) throw new Error(`Diễn đàn dùng giải ${FORUM.event} không có trong EVENTS.`);
  for (const { email } of ACCOUNTS) if (!/^[a-z0-9.]+@example\.com$/.test(email)) throw new Error(`Tài khoản demo phải dùng email @example.com: ${email}`);
  for (const item of [...EVENTS, ...ORGS]) if (!item.slug.startsWith('demo-')) throw new Error(`Slug demo phải bắt đầu bằng demo-: ${item.slug}`);
  // Mỗi giải có ảnh bìa trong scripts/demo-assets và có dòng ghi nguồn ở src/lib/imageCredits.cjs (trang /nguon-anh).
  for (const item of EVENTS) {
    if (!fs.existsSync(bannerPath(item.slug))) throw new Error(`Thiếu ảnh bìa ${bannerPath(item.slug)}`);
    if (!DEMO_BANNERS.some(credit => credit.slug === item.slug)) throw new Error(`Thiếu dòng ghi nguồn ảnh cho ${item.slug}`);
  }
}

/** Gọi REST API; gặp 429 thì chờ đúng Retry-After rồi gọi lại. */
function apiClient(base) {
  // raw: gửi thẳng dữ liệu nhị phân (ảnh) với kiểu nội dung riêng thay cho JSON.
  return async function call(path, { method = 'GET', body, raw, contentType, token, headers = {} } = {}) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await fetch(base + path, {
        method, headers: { 'Content-Type': raw ? contentType : 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
        ...(raw ? { body: raw } : body === undefined ? {} : { body: JSON.stringify(body) }),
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
  // Hàm được gọi trực tiếp vẫn phải kiểm kết nối thật, không chỉ dựa vào rào ở CLI.
  assertDemoDevUri(`mongodb://${mongoose.connection.host}:${mongoose.connection.port}/${mongoose.connection.name}`);
  const apiTarget = new URL(base);
  if (!['127.0.0.1', 'localhost'].includes(apiTarget.hostname) || apiTarget.protocol !== 'http:') throw new Error('Chỉ cho phép API dev trên máy.');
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
    for (const item of POSTS) record(fixture(item.runner).fullName, 'bài cộng đồng', 'sẽ tạo');
    for (const item of COMMENTS) record(fixture(item.runner).fullName, 'bình luận', 'sẽ tạo');
    for (const [from] of FOLLOWS) record(fixture(from).fullName, 'theo dõi', 'sẽ tạo');
    for (const item of FORUM.posts) record(fixture(item.runner).fullName, 'bài diễn đàn giải', 'sẽ tạo');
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
        status: item.status, reason: item.reason || 'Hồ sơ ban tổ chức đầy đủ.',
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
    // Kịch bản demo đôi khi phải đi ngược luật trạng thái giải (src/lib/eventStatus.cjs), ví dụ mở lại giải đã kết
    // thúc để bù vé khi lần chạy trước dừng giữa chừng. API chặn đúng việc này (P23), nên chỉ bước đi ngược được ghi
    // thẳng vào DB demo; bước hợp lệ vẫn đi qua API của chủ giải như người dùng thật.
    const moveTo = async (status, extra = {}) => {
      const { status: from } = await Event.findById(id).select('status').lean();
      if (canChangeEventStatus(from, status)) return patch({ status, ...extra });
      await Event.updateOne({ _id: id }, { $set: { status } });
      if (Object.keys(extra).length) await patch(extra);
    };

    // Giải đã có mà kịch bản đổi (tên, địa điểm, lịch của giải không có mốc cuối, quy định cự ly) thì cập nhật qua API
    // của chủ giải. Giải đang bị ẩn thì API không cho sửa, nên bỏ qua.
    const editable = (event.moderation?.state || 'ACTIVE') === 'ACTIVE';
    if (editable && event.name !== item.name) { await patch({ name: item.name }); changed = true; }
    if (editable && (event.location?.city !== item.city || event.location?.venue !== item.venue)) {
      await patch({ location: { city: item.city, venue: item.venue } });
      changed = true;
    }
    // Lịch chỉ được dời khi ngày chạy đã qua (giải "đang mở" mà đã quá ngày thì vô lý). Không dời giải còn hạn, vì có
    // thể người thật đã đăng ký theo ngày đó; không đụng giải đã hủy.
    if (editable && !item.final && item.status !== 'CANCELLED' && !(new Date(event.dateInfo?.raceDate) > now)) {
      await patch({ dateInfo: item.open(now) });
      changed = true;
    }

    const categories = {};
    for (const category of item.categories) {
      let found = await EventCategory.findOne({ eventId: id, code: category.code }).lean();
      if (!found) { found = (await call(`/admin/events/${id}/categories`, { method: 'POST', token: owner.token, body: category })).category; changed = true; }
      else if (editable && (found.name !== category.name || found.rules?.minAge !== category.rules.minAge || found.rules?.cutOffTimeMinutes !== category.rules.cutOffTimeMinutes)) {
        await call(`/admin/events/${id}/categories/${found._id}`, { method: 'PATCH', token: owner.token, body: { name: category.name, rules: category.rules } });
        changed = true;
      }
      categories[category.code] = String(found._id);
    }

    // Ảnh bìa riêng của giải: tải lên bằng tài khoản chủ giải (backend chỉ cho gắn ảnh do chính chủ giải tải), chỉ khi
    // giải chưa có ảnh, nên chạy lại không tải trùng.
    if (editable && !event.bannerUrl) {
      const uploaded = await call(`/admin/events/${id}/images?kind=banner`, { method: 'POST', token: owner.token, raw: fs.readFileSync(bannerPath(item.slug)), contentType: 'image/webp' });
      await patch({ bannerUrl: uploaded.url });
      changed = true;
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
      if (!openNow) await moveTo('REGISTRATION_OPEN', { dateInfo: item.open(now) });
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
    // Phát kit trước (vài ngày trước giải), check-in sau (sáng ngày chạy), như quy trình thật.
    const pendingLogistics = [];
    for (const [list, accountType, field, route] of [[item.kit, 'RACE_KIT', 'raceKitIssued', 'race-kit'], [item.checkin, 'CHECKIN', 'hasCheckedIn', 'checkin']]) {
      for (const runner of list || []) {
        // Vé đã chuyển nhượng sang người khác thì không còn của người chạy demo: bỏ qua, không check-in vé người khác.
        const registration = await Registration.findOne({ eventId: id, userId: users[runner] }).lean();
        if (registration && !registration.logistics?.[field]) pendingLogistics.push({ accountType, route, registrationId: String(registration._id) });
      }
    }
    if (pendingLogistics.length) {
      // Cổng nhân sự chỉ nhận giải đang hoạt động. Giải đã kết thúc (vd. lần chạy trước dừng giữa chừng sau khi đã
      // trả về COMPLETED) thì mở lại như khi bù vé; bước "trạng thái cuối" bên dưới trả về trạng thái và mốc ngày gốc.
      const current = await Event.findById(id).lean();
      if (!OPERATING_STATUSES.includes(current.status)) await moveTo('REGISTRATION_OPEN', { dateInfo: item.open(now) });
      const loginCodes = {};
      for (const { accountType, route, registrationId } of pendingLogistics) {
        loginCodes[accountType] ||= (await EventAccount.findOne({ eventId: id, accountType, status: 'ACTIVE' }).lean()).loginCode;
        await call(`/staff/events/${id}/${route}`, { method: 'POST', headers: { 'x-login-code': loginCodes[accountType] }, body: { registrationId } });
      }
      changed = true;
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
      await moveTo(item.status, datesDiffer ? { dateInfo: finalDates } : {});
      changed = true;
    }

    // Chỉ bổ sung trường chưa có: chạy lại không ghi đè nội dung chủ giải đã biên tập, kể cả mảng rỗng.
    if (editable) {
      const latest = await Event.findById(id).lean();
      const sample = demoEventContent(item, latest.dateInfo.raceDate);
      const missing = Object.fromEntries(Object.entries(sample).filter(([key]) => latest[key] === undefined));
      if (Object.keys(missing).length) { await patch(missing); changed = true; }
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
  // ---- Bài đăng cộng đồng: đăng, thích, báo cáo đều qua API; thích và báo cáo lại cùng bài thì API không tạo thêm ----
  const Post = require('../src/backend/models/Post');
  const PostLike = require('../src/backend/models/PostLike');
  const PostReport = require('../src/backend/models/PostReport');
  for (const item of POSTS) {
    const who = fixture(item.runner).fullName;
    let post = await Post.findOne({ authorId: users[item.runner], text: item.text, eventId: null }).select({ _id: 1, hiddenAt: 1 }).lean();
    // Super Admin đã ẩn bài (ví dụ trong buổi demo) thì tôn trọng quyết định đó: không thích, không báo cáo, không bỏ ẩn.
    if (post?.hiddenAt) { record(who, 'bài cộng đồng', 'bị ẩn, bỏ qua'); continue; }
    let changed = false;
    if (!post) {
      post = { _id: (await call('/posts', { method: 'POST', token: await tokenOf(item.runner), body: { text: item.text } })).post.id };
      changed = true;
    }
    for (const liker of item.likes ?? []) {
      if (await PostLike.exists({ postId: post._id, userId: users[liker] })) continue;
      // Người thích đã bị khóa hay đã tắt hồ sơ sau buổi demo thì API từ chối (403); bỏ qua lượt đó, seed chạy tiếp.
      const done = await call(`/posts/${post._id}/like`, { method: 'PUT', token: await tokenOf(liker) }).catch(error => {
        if (error.status === 403) return null;
        throw error;
      });
      if (done) changed = true;
    }
    if (item.report && !(await PostReport.exists({ postId: post._id, reporterId: users[item.report.by] }))) {
      await call(`/posts/${post._id}/report`, { method: 'POST', token: await tokenOf(item.report.by), body: { reason: item.report.reason, note: item.report.note } });
      changed = true;
    }
    record(who, 'bài cộng đồng', changed ? 'tạo mới' : 'có sẵn');
  }
  // ---- P27: bình luận, theo dõi, diễn đàn giải; cùng cách "đã có thì bỏ qua", mọi lệnh ghi qua API ----
  const PostComment = require('../src/backend/models/PostComment');
  const Follow = require('../src/backend/models/Follow');
  // Sau buổi demo, người demo có thể đã bị khóa, đã tắt hồ sơ hay giải đã bị ẩn: API từ chối (403, 404). Bỏ qua lệnh đó và
  // chạy tiếp, không dừng cả lượt seed (soát chuyên gia 30-11). Trả true khi lệnh thành công.
  const tolerated = promise => promise.then(() => true, error => {
    if (error.status === 403 || error.status === 404) return false;
    throw error;
  });
  for (const item of COMMENTS) {
    const who = fixture(item.runner).fullName;
    const target = POSTS[item.post];
    const post = await Post.findOne({ authorId: users[target.runner], text: target.text, eventId: null }).select({ _id: 1, hiddenAt: 1 }).lean();
    if (!post || post.hiddenAt) { record(who, 'bình luận', 'bài bị ẩn hay không còn, bỏ qua'); continue; }
    if (await PostComment.exists({ postId: post._id, authorId: users[item.runner], text: item.text })) { record(who, 'bình luận', 'có sẵn'); continue; }
    const done = await tolerated(call(`/posts/${post._id}/comments`, { method: 'POST', token: await tokenOf(item.runner), body: { text: item.text } }));
    record(who, 'bình luận', done ? 'tạo mới' : 'bị từ chối, bỏ qua');
  }
  for (const [from, to] of FOLLOWS) {
    const who = fixture(from).fullName;
    if (await Follow.exists({ followerId: users[from], followeeId: users[to] })) { record(who, 'theo dõi', 'có sẵn'); continue; }
    const target = await CommunityProfile.findOne({ userId: users[to] }).select({ handle: 1 }).lean();
    if (!target) { record(who, 'theo dõi', 'người kia không còn hồ sơ, bỏ qua'); continue; }
    const done = await tolerated(call(`/posts/follows/${target.handle}`, { method: 'PUT', token: await tokenOf(from) }));
    record(who, 'theo dõi', done ? 'tạo mới' : 'bị từ chối, bỏ qua');
  }
  const forumEvent = await Event.findOne({ slug: FORUM.event }).select({ _id: 1 }).lean();
  for (const item of FORUM.posts) {
    const who = fixture(item.runner).fullName;
    if (await Post.exists({ authorId: users[item.runner], text: item.text, eventId: forumEvent._id })) { record(who, 'bài diễn đàn giải', 'có sẵn'); continue; }
    const done = await tolerated(call('/posts', { method: 'POST', token: await tokenOf(item.runner), body: { text: item.text, eventId: String(forumEvent._id) } }));
    record(who, 'bài diễn đàn giải', done ? 'tạo mới' : 'bị từ chối, bỏ qua');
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
    await connectDemoDatabase(process.env.MONGODB_URI);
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

module.exports = { seedDemoPlatform, connectDemoDatabase, ACCOUNTS, EVENTS, ORGS, APPLICATIONS, COMMUNITY, POSTS, COMMENTS, FOLLOWS, FORUM, vnAt };
