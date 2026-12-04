// Tiền demo chỉ dành cho DB dev: mọi khoản nạp, mua vé, đối soát, rao bán và rút tiền đều đi qua REST API.
// Không chuyển tiền ngân hàng thật. Chỉ đọc model để biết bước nào đã có; không gọi service ghi hay sửa model.
// Thiếu --apply chỉ in kế hoạch. Chạy seedDemoPlatform.js --apply trước để có đủ tài khoản và hai tổ chức.
// DEMO_PASSWORD, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD lấy từ môi trường, không bao giờ in ra.
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { connectDemoDatabase, ACCOUNTS, ORGS, vnAt } = require('./seedDemoPlatform');
const { canChangeEventStatus } = require('../src/lib/eventStatus.cjs');

const REQUIRED_KEYS = ['btc.hanoi', 'btc.saigon', ...Array.from({ length: 12 }, (_, i) => 'runner' + String(i + 1).padStart(2, '0'))];
const TOPUPS = [
  ['runner03', 300000], ['runner12', 300000], ['runner10', 200000],
  ['runner04', 200000], ['runner05', 200000], ['runner09', 200000],
];
// Tài khoản giả, chỉ DB dev, không phải tài khoản thật; dùng cho cả QR vé và QR nạp ví.
const DEV_BANK = Object.freeze({ bankBin: '970436', bankName: 'Vietcombank', accountNo: '0000000000', accountName: 'RUNFURTHER DEMO' });
const DEV_WITHDRAW_BANK = Object.freeze({ name: 'Vietcombank (tài khoản giả)', accountNumber: '0000000000', accountName: 'RUNFURTHER DEMO TAI KHOAN GIA' });
const EVENTS = [
  { key: 'A', slug: 'demo-chay-vi-cong-dong-2027', name: 'Chạy Vì Cộng Đồng Hà Nội 2027', org: 'hanoi', days: 50,
    city: 'Hà Nội', venue: 'Công viên Thống Nhất',
    categories: [{ code: '5K', name: '5K', distance: 5, price: 50000, quotaTotal: 50 }, { code: '10K', name: '10K', distance: 10, price: 80000, quotaTotal: 50 }],
    tickets: [{ runner: 'runner03', code: '5K', method: 'WALLET' }, { runner: 'runner01', code: '10K', method: 'VIETQR' }, { runner: 'runner04', code: '10K', method: 'WALLET', listing: true }, { runner: 'runner02', code: '5K', method: 'VIETQR', pending: true }] },
  { key: 'B', slug: 'demo-ven-song-han-10k-2027', name: 'Ven Sông Hàn 10K 2027', org: 'saigon', days: 45,
    city: 'Đà Nẵng', venue: 'Công viên bờ Đông cầu Rồng', cancelled: true,
    categories: [{ code: '10K', name: '10K', distance: 10, price: 60000, quotaTotal: 40 }],
    tickets: [{ runner: 'runner05', code: '10K', method: 'WALLET' }, { runner: 'runner09', code: '10K', method: 'WALLET' }] },
];
const fixture = key => ACCOUNTS.find(item => item.key === key);
const email = key => fixture(key).email;
const topupKey = key => `demo-money-v1-${key}`;
const topupRequestKey = (id, key) => `TOPUP-${id}-${topupKey(key)}`;
const sameBank = info => info && ['bankBin', 'accountNo', 'accountName'].every(key => info[key] === DEV_BANK[key]);
const money = amount => `${amount.toLocaleString('vi-VN')}đ`;
const missingPlatform = detail => new Error(`${detail}; chạy node scripts/seedDemoPlatform.js --apply trước.`);

// Theo khuôn apiClient/call của seed nền tảng: giữ nguyên lỗi API và tôn trọng giới hạn tốc độ của app.
function apiClient(base) {
  return async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await fetch(base + path, {
        method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      let data;
      try { data = text ? JSON.parse(text) : null; } catch { throw new Error(`${method} ${path} → ${response.status}: phản hồi không phải JSON.`); }
      if (response.status === 429) {
        let remaining = (Number(response.headers.get('retry-after')) || 5) * 1000;
        while (remaining > 0) { const wait = Math.min(remaining, 60000); await new Promise(resolve => setTimeout(resolve, wait)); remaining -= wait; }
        continue;
      }
      if (!response.ok) throw new Error(`${method} ${path} → ${response.status}: ${data?.message || 'API từ chối thao tác.'}`);
      return data;
    }
    throw new Error(`${method} ${path}: vẫn bị giới hạn tốc độ sau nhiều lần chờ.`);
  };
}

async function seedDemoMoney({ apply = false, base, password, adminEmail, adminPassword, now = new Date(), log = console.log } = {}) {
  // Tái dùng chính rào DB của seed nền tảng khi được gọi trực tiếp, không mở kết nối thứ hai.
  await connectDemoDatabase(`mongodb://${mongoose.connection.host}:${mongoose.connection.port}/${mongoose.connection.name}`, { connect: async () => {} });
  const target = new URL(base);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.protocol !== 'http:' || target.username || target.password || target.pathname !== '/api' || target.search || target.hash) throw new Error('Chỉ cho phép API dev trên máy tại /api.');
  const User = require('../src/backend/models/User');
  const Organization = require('../src/backend/models/Organization');
  const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
  const Event = require('../src/backend/models/Event');
  const EventAccount = require('../src/backend/models/EventAccount');
  const EventCategory = require('../src/backend/models/EventCategory');
  const Booking = require('../src/backend/models/Booking');
  const Registration = require('../src/backend/models/Registration');
  const PaymentRequest = require('../src/backend/models/PaymentRequest');
  const MarketplaceListing = require('../src/backend/models/MarketplaceListing');
  const WithdrawalRequest = require('../src/backend/models/WithdrawalRequest');
  const PlatformSetting = require('../src/backend/models/PlatformSetting');
  const Wallet = require('../src/backend/models/Wallet');
  const Refund = require('../src/backend/models/Refund');
  const call = apiClient(base);
  const steps = [];
  const record = (who, step, exists) => {
    const result = exists ? 'đã có, bỏ qua' : apply ? 'đã chuẩn bị qua API' : 'sẽ chuẩn bị';
    steps.push({ who, step, result }); log(`  ${who} · ${step}: ${result}`);
  };

  // Kiểm toàn bộ trước lệnh ghi đầu tiên: lỗi ở runner12 hay slug B không được để lại tiền ở runner03.
  if (!REQUIRED_KEYS.every(key => /^demo\.[a-z0-9.]+@example\.com$/.test(email(key))) || ![...EVENTS, ...ORGS].every(item => item.slug.startsWith('demo-'))) throw new Error('Chỉ dùng email demo @example.com và slug demo-.');
  const users = {}, orgs = {};
  for (const key of REQUIRED_KEYS) {
    const found = await User.findOne({ email: email(key) }).select('+passwordHash').lean();
    if (!found) throw missingPlatform(`Thiếu ${email(key)}`);
    if (found.status !== 'ACTIVE' || found.mustChangePassword || found.systemRole === 'SUPER_ADMIN') throw new Error(`${email(key)} không còn sẵn sàng đăng nhập demo (bị khóa, cần đổi mật khẩu hoặc sai vai trò).`);
    users[key] = found;
  }
  for (const item of ORGS) {
    const found = await Organization.findOne({ slug: item.slug }).lean();
    if (!found) throw missingPlatform(`Thiếu tổ chức ${item.slug}`);
    if (String(found.ownerId) !== String(users[item.owner]._id)) throw new Error(`Tổ chức ${item.slug} thuộc tài khoản khác.`);
    if (found.status !== 'ACTIVE' || (found.expiresAt && found.expiresAt <= now)) throw new Error(`Tổ chức ${item.slug} không còn hoạt động.`);
    if (!await OrganizerApplication.exists({ userId: users[item.owner]._id, status: 'APPROVED' })) throw missingPlatform(`Chưa có quyền tổ chức của ${email(item.owner)}`);
    orgs[item.key] = found;
  }
  if (apply) {
    if (typeof password !== 'string' || password.length < 12) throw new Error('Cần DEMO_PASSWORD dài ít nhất 12 ký tự để chạy --apply.');
    for (const key of REQUIRED_KEYS) if (!await bcrypt.compare(password, users[key].passwordHash || '')) throw new Error(`Email ${email(key)} có mật khẩu khác DEMO_PASSWORD. Dừng, không đụng tài khoản này.`);
    if (!adminEmail || !adminPassword) throw new Error('Cần SEED_ADMIN_EMAIL và SEED_ADMIN_PASSWORD của Super Admin có sẵn.');
  }

  async function ticketState(eventId, runner) {
    if (!eventId) return {};
    const filter = { eventId, userId: users[runner]._id };
    const registration = await Registration.findOne(filter).sort({ createdAt: -1 }).lean();
    const booking = registration ? await Booking.findById(registration.payment.bookingId).lean() : await Booking.findOne(filter).sort({ createdAt: -1 }).lean();
    // Vé bán lại vẫn mang bookingId gốc: không cấp lại vé cho người bán khi người mua đang giữ vé.
    const ticket = registration || (booking ? await Registration.findOne({ 'payment.bookingId': booking._id }).lean() : null);
    const payment = booking ? await PaymentRequest.findOne({ kind: 'BOOKING', bookingId: booking._id }).lean() : null;
    return { ticket, booking, payment };
  }

  const existing = {}, seedTopups = {};
  for (const item of EVENTS) {
    const found = await Event.findOne({ slug: item.slug }).lean();
    const org = ORGS.find(org => org.key === item.org);
    if (found && (String(found.createdBy) !== String(users[org.owner]._id) || String(found.organizerId) !== String(orgs[item.org]._id))) throw new Error(`Giải ${item.slug} thuộc tài khoản khác hoặc tổ chức khác.`);
    if (found && (found.moderation?.state || 'ACTIVE') !== 'ACTIVE') throw new Error(`Giải ${item.slug} đang bị kiểm duyệt. Dừng, không ghi đè quyết định.`);
    if (found && !await EventAccount.exists({ eventId: found._id, userId: users[org.owner]._id, accountType: 'EVENT_ADMIN', status: 'ACTIVE' })) throw new Error(`Thiếu quyền chủ giải ${item.slug}; không có API để seed tự sửa quyền này.`);
    if (found && (found.status === 'COMPLETED' || (!item.cancelled && found.status === 'CANCELLED'))) throw new Error(`Giải ${item.slug} đã ở trạng thái cuối ${found.status}; API không cho mở lại.`);
    const categories = {};
    for (const category of item.categories) {
      const saved = found ? await EventCategory.findOne({ eventId: found._id, code: category.code }).lean() : null;
      if (saved && ['price', 'distance', 'quotaTotal'].some(key => saved[key] !== category[key])) throw new Error(`Cự ly ${item.slug}/${category.code} đã khác giá hoặc số suất demo. Dừng để không đổi vé đã bán.`);
      categories[category.code] = saved;
    }
    const tickets = {};
    for (const ticket of item.tickets) {
      const state = await ticketState(found?._id, ticket.runner);
      const category = categories[ticket.code];
      // Có vé chưa đủ: trả nhầm phương thức sẽ cho số tiền khóa khác trong luồng hoàn tiền cần demo.
      if (state.ticket && (!category || String(state.ticket.categoryId) !== String(category._id) || state.ticket.payment.paymentMethod !== ticket.method || state.ticket.payment.paidAmount !== category.price || !state.booking)) throw new Error(`Vé ${email(ticket.runner)} ở ${item.slug} khác cự ly hoặc thanh toán demo. Dừng, không thay vé có sẵn.`);
      if (ticket.listing && state.ticket) {
        const listing = await MarketplaceListing.findOne({ registrationId: state.ticket._id }).lean();
        if (listing && (listing.listingType !== 'BIB_TRANSFER' || listing.price !== 80000 || String(listing.sellerId) !== String(users[ticket.runner]._id))) throw new Error(`Tin rao của ${email(ticket.runner)} khác giá hoặc người bán demo. Dừng, không sửa tin có sẵn.`);
      }
      if (state.payment?.status === 'REJECTED' && !state.ticket) throw new Error(`Đối soát của ${email(ticket.runner)} ở ${item.slug} đã bị từ chối. Dừng để giữ quyết định của chủ giải.`);
      if (found?.status === 'CANCELLED' && !state.ticket) throw new Error(`Giải ${item.slug} đã hủy mà thiếu vé ${email(ticket.runner)}; API không cho mua thêm vé giải đã hủy.`);
      tickets[ticket.runner] = state;
    }
    existing[item.key] = { event: found, categories, tickets };
  }
  for (const [runner, amount] of TOPUPS) {
    const payment = await PaymentRequest.findOne({ requestKey: topupRequestKey(users[runner]._id, runner) }).lean();
    if (payment && (payment.kind !== 'TOPUP' || String(payment.userId) !== String(users[runner]._id) || payment.amount !== amount)) throw new Error(`Lệnh nạp của ${email(runner)} có khóa seed nhưng khác người hoặc số tiền.`);
    if (payment?.status === 'REJECTED') throw new Error(`Lệnh nạp của ${email(runner)} đã bị từ chối. Không tạo khóa khác để nạp bù.`);
    const wallet = await Wallet.findOne({ userId: users[runner]._id }).lean();
    if (wallet && wallet.status !== 'ACTIVE') throw new Error(`Ví ${email(runner)} đang bị khóa. Dừng trước khi ghi.`);
    seedTopups[runner] = payment;
  }
  const topupSetting = await PlatformSetting.findOne({ key: 'WALLET_TOPUP' }).lean();
  // Một người chỉ được có một yêu cầu đang mở; không tự hủy hay thay tài khoản nhận của yêu cầu có sẵn.
  const openWithdrawal = await WithdrawalRequest.findOne({ userId: users.runner10._id, status: { $in: ['PENDING', 'PROCESSING'] } }).lean();
  if (openWithdrawal && (openWithdrawal.amount !== 50000 || openWithdrawal.bank.accountNumber !== DEV_WITHDRAW_BANK.accountNumber || openWithdrawal.bank.accountName !== DEV_WITHDRAW_BANK.accountName)) throw new Error('runner10 có yêu cầu rút đang mở khác dữ liệu demo. Dừng trước khi ghi.');
  const withdrawal = openWithdrawal || await WithdrawalRequest.findOne({ userId: users.runner10._id, amount: 50000, 'bank.accountNumber': DEV_WITHDRAW_BANK.accountNumber, 'bank.accountName': DEV_WITHDRAW_BANK.accountName }).sort({ createdAt: -1 }).lean();

  const tokens = {};
  let adminToken;
  if (apply) {
    const admin = await call('/auth/login', { method: 'POST', body: { email: adminEmail, password: adminPassword } }).catch(() => { throw new Error('Không đăng nhập được Super Admin bằng SEED_ADMIN_EMAIL và SEED_ADMIN_PASSWORD.'); });
    if (admin.user?.systemRole !== 'SUPER_ADMIN' || admin.user.mustChangePassword || REQUIRED_KEYS.some(key => String(users[key]._id) === String(admin.user.id))) throw new Error('SEED_ADMIN_EMAIL phải là Super Admin có sẵn, đã đổi mật khẩu tạm và khác tài khoản demo.');
    adminToken = admin.token;
  }
  async function tokenOf(key) {
    if (!tokens[key]) tokens[key] = (await call('/auth/login', { method: 'POST', body: { email: email(key), password } })).token;
    return tokens[key];
  }

  const bankReady = topupSetting?.bankTransferEnabled === true && sameBank(topupSetting.bankAccountInfo);
  if (apply && !bankReady) await call('/admin/platform/topup-account', { method: 'PUT', token: adminToken, body: { bankTransferEnabled: true, bankAccountInfo: DEV_BANK } });
  record('Super Admin', 'tài khoản giả nhận nạp ví (chỉ DB dev)', bankReady);
  for (const [runner, amount] of TOPUPS) {
    let payment = seedTopups[runner];
    const approved = payment?.status === 'APPROVED';
    if (apply && !approved) {
      if (!payment) payment = (await call('/wallet/topup', { method: 'POST', token: await tokenOf(runner), headers: { 'Idempotency-Key': topupKey(runner) }, body: { amount } })).paymentRequest;
      await call(`/admin/payments/${payment._id}/review`, { method: 'POST', token: adminToken, body: {
        status: 'APPROVED', receivedAmount: amount, bankReference: `DEMO-MONEY-TOPUP-${runner.toUpperCase()}`,
        reviewNote: 'Giao dịch giả của seed tiền, chỉ DB dev; không nhận tiền thật.',
      } });
    }
    record(email(runner), `nạp ví ${money(amount)} và Super Admin duyệt`, approved);
  }

  for (const item of EVENTS) {
    const state = existing[item.key];
    const ownerKey = ORGS.find(org => org.key === item.org).owner;
    let current = state.event;
    const hadEvent = Boolean(current);
    if (apply && !current) current = (await call('/admin/events', { method: 'POST', token: await tokenOf(ownerKey), body: {
      slug: item.slug, name: item.name, organizerId: String(orgs[item.org]._id),
      location: { city: item.city, venue: item.venue }, addons: [],
      dateInfo: { registrationStart: vnAt(now, -1, '00:00'), registrationEnd: vnAt(now, item.days - 7, '23:00'), raceDate: vnAt(now, item.days, '05:00') },
      ...(item.key === 'A' ? { bankTransferEnabled: true, bankAccountInfo: DEV_BANK } : { bankTransferEnabled: false }),
    } })).event;
    record(item.name, 'giải theo slug ' + item.slug, hadEvent);
    const patch = async body => {
      current = (await call(`/admin/events/${current._id}`, { method: 'PATCH', token: await tokenOf(ownerKey), body })).event;
    };
    const moveTo = async status => {
      if (!canChangeEventStatus(current.status, status)) throw new Error(`API không cho ${item.slug} đổi ${current.status} → ${status}. Dừng, không sửa model.`);
      await patch({ status });
    };
    for (const category of item.categories) {
      const saved = state.categories[category.code];
      if (apply && !saved) state.categories[category.code] = (await call(`/admin/events/${current._id}/categories`, { method: 'POST', token: await tokenOf(ownerKey), body: category })).category;
      record(item.name, `cự ly ${category.code}, ${money(category.price)}, ${category.quotaTotal} suất`, Boolean(saved));
    }
    const transferReady = state.event?.bankTransferEnabled === true && sameBank(state.event.bankAccountInfo);
    if (item.key === 'A') {
      if (apply && !(current.bankTransferEnabled === true && sameBank(current.bankAccountInfo))) await patch({ bankTransferEnabled: true, bankAccountInfo: DEV_BANK });
      record(item.name, 'QR Vietcombank 970436, tài khoản giả 0000000000', transferReady);
    }
    // Giải B đã hủy thì giữ nguyên: không có API mua bù vé hay quay ngược trạng thái cuối.
    const opened = ['REGISTRATION_OPEN', 'CANCELLED'].includes(state.event?.status);
    if (apply && !['REGISTRATION_OPEN', 'CANCELLED'].includes(current.status)) {
      if (current.status === 'DRAFT') await moveTo('PUBLISHED');
      await moveTo('REGISTRATION_OPEN');
    }
    record(item.name, 'mở đăng ký trước khi mua vé', opened);
    for (const ticket of item.tickets) {
      const saved = state.tickets[ticket.runner];
      let reg = saved.ticket;
      const done = Boolean(reg) || (ticket.pending && Boolean(saved.payment?.submittedAt) && saved.payment.status === 'PENDING');
      if (apply && !done) {
        let { booking, payment } = saved;
        // Đơn đã gửi đối soát được duyệt muộn; đơn chưa gửi mà hết hạn thì API tạo giữ chỗ mới và tự nhả suất cũ.
        const usable = booking && (booking.status === 'HOLD' && new Date(booking.expiresAt) > new Date() || payment?.status === 'PENDING' && payment.submittedAt && ['HOLD', 'EXPIRED'].includes(booking.status));
        if (!usable) {
          const runner = fixture(ticket.runner);
          booking = (await call('/bookings/hold', { method: 'POST', token: await tokenOf(ticket.runner), body: {
            eventId: String(current._id), categoryId: String(state.categories[ticket.code]._id), paymentMethod: ticket.method, usePoints: false,
            runnerInfo: { fullName: runner.fullName, email: runner.email, phone: '0000000000', birthday: runner.birthday, gender: runner.gender, nationality: 'Việt Nam', shirtSize: 'M' },
          } })).booking;
          payment = null;
        }
        if (ticket.method === 'WALLET') {
          reg = (await call(`/bookings/${booking._id}/confirm`, { method: 'POST', token: await tokenOf(ticket.runner), body: { paymentMethod: 'WALLET' } })).registration;
        } else {
          if (!payment?.submittedAt) payment = (await call(`/bookings/${booking._id}/confirm`, { method: 'POST', token: await tokenOf(ticket.runner), body: { paymentMethod: 'VIETQR' } })).paymentRequest;
          if (!ticket.pending) reg = (await call(`/admin/events/${current._id}/payments/${payment._id}/review`, { method: 'POST', token: await tokenOf(ownerKey), body: {
            status: 'APPROVED', bankReference: `DEMO-MONEY-BOOKING-${ticket.runner.toUpperCase()}`,
            reviewNote: 'Giao dịch giả đã đối soát trong DB dev; không nhận chuyển khoản thật.',
          } })).registration;
        }
      }
      record(email(ticket.runner), `${item.key}/${ticket.code} · ${ticket.method}${ticket.pending ? ' · đã gửi đối soát, giữ PENDING' : ' · vé đã trả tiền'}`, done);
      if (ticket.listing) {
        const listing = reg ? await MarketplaceListing.findOne({ registrationId: reg._id }).lean() : null;
        if (apply && !listing && reg.status === 'CONFIRMED' && String(reg.userId) === String(users[ticket.runner]._id)) await call('/marketplace', { method: 'POST', token: await tokenOf(ticket.runner), body: {
          listingType: 'BIB_TRANSFER', registrationId: String(reg._id), title: `Nhượng BIB 10K - ${item.name}`, description: 'Vé chuyển nhượng trong bộ dữ liệu demo trên DB dev.', price: 80000,
        } });
        // Vé đã hủy hoặc đã bán trong buổi demo cũng được bỏ qua; không mua vé khác để mở lại tin.
        record(email(ticket.runner), 'rao BIB 10K giá 80.000đ, để mở cho runner10', Boolean(listing) || Boolean(reg && reg.status !== 'CONFIRMED'));
      }
    }
    if (item.cancelled) {
      if (apply && current.status !== 'CANCELLED') { await moveTo('REGISTRATION_CLOSED'); await moveTo('CANCELLED'); }
      record(item.name, 'đã hủy, KHÔNG bấm Hoàn tiền vé', state.event?.status === 'CANCELLED');
    }
  }
  if (apply && !withdrawal) await call('/withdrawals', { method: 'POST', token: await tokenOf('runner10'), body: { amount: 50000, bank: DEV_WITHDRAW_BANK } });
  record(email('runner10'), 'rút 50.000đ về tài khoản giả, chờ Super Admin nhận xử lý', Boolean(withdrawal));

  // Đọc trạng thái thực để lần chạy sau buổi demo không báo nhầm vé đã hủy hay tin đã bán là đang sẵn sàng.
  const finalA = await Event.findOne({ slug: EVENTS[0].slug }).lean();
  const finalB = await Event.findOne({ slug: EVENTS[1].slug }).lean();
  const walletText = async runner => {
    const wallet = await Wallet.findOne({ userId: users[runner]._id }).lean();
    return `ví ${money(wallet?.balance ?? 0)}, khóa ${money(wallet?.lockedBalance ?? 0)}`;
  };
  const ticketText = async (runner, code, method) => {
    const { ticket, payment } = await ticketState(finalA?._id, runner);
    return ticket ? `A/${code} ${ticket.status}, trả ${method}; ${await walletText(runner)}` : `Chưa có vé; ${payment?.status || 'chưa có đối soát'}; ${await walletText(runner)}`;
  };
  const listingTicket = await ticketState(finalA?._id, 'runner04');
  const finalListing = listingTicket.ticket ? await MarketplaceListing.findOne({ registrationId: listingTicket.ticket._id }).lean() : null;
  const pendingTicket = await ticketState(finalA?._id, 'runner02');
  const finalWithdrawal = await WithdrawalRequest.findOne({ userId: users.runner10._id }).sort({ createdAt: -1 }).lean();
  const finalTopups = await PaymentRequest.countDocuments({ requestKey: { $in: TOPUPS.map(([runner]) => topupRequestKey(users[runner]._id, runner)) }, status: 'APPROVED' });
  const pendingRefunds = finalB ? await Booking.countDocuments({ eventId: finalB._id, status: 'PAID' }) : 0;
  const refunded = finalB ? await Refund.countDocuments({ eventId: finalB._id }) : 0;
  const runner12Booking = finalA ? await Booking.exists({ eventId: finalA._id, userId: users.runner12._id }) : null;
  const planned = (plan, actual) => apply ? actual : `Kế hoạch: ${plan}. Hiện tại: ${actual}`;
  const table = [
    ['Nạp ví demo', TOPUPS.map(([runner]) => email(runner)).join(', '), planned('300.000đ cho runner03/12; 200.000đ cho runner10/04/05/09', `${finalTopups}/6 yêu cầu seed đã duyệt`), 'Super Admin xem tab Nạp ví, các giao dịch được ghi rõ là giả'],
    ['Hủy vé trả ví', email('runner03'), planned('A/5K 50.000đ; ví còn 250.000đ', await ticketText('runner03', '5K', 'ví')), 'Hủy vé để nhận 50.000đ vào ví, không khóa'],
    ['Hủy vé chuyển khoản', email('runner01'), planned('A/10K 80.000đ, chủ giải đã duyệt', await ticketText('runner01', '10K', 'chuyển khoản')), 'Hủy vé; 80.000đ hoàn bị khóa, chỉ dùng mua vé'],
    ['Mua BIB chuyển nhượng', `${email('runner04')} → ${email('runner10')}`, planned('Tin ACTIVE 80.000đ; ví runner10 còn 150.000đ', `Tin ${finalListing?.status || 'chưa có'} 80.000đ; runner10 ${await walletText('runner10')}`), 'runner10 mua tin của runner04 trên chợ chuyển nhượng'],
    ['Chủ giải đối soát', `${email('runner02')}, ${email('btc.hanoi')}`, planned('A/5K 50.000đ, đã báo chuyển khoản, chưa duyệt', `Đơn ${pendingTicket.booking?.status || 'chưa có'}; đối soát ${pendingTicket.payment?.status || 'chưa có'}`), 'Chủ giải duyệt; sau 10 phút vẫn duyệt được nếu còn suất'],
    ['Xem QR rồi mua bằng ví', email('runner12'), planned('Chưa mua vé A; ví 300.000đ; QR tài khoản giả', `${runner12Booking ? 'Đã có đơn A' : 'Chưa mua vé A'}; ${await walletText('runner12')}; QR Vietcombank 970436 / 0000000000 / RUNFURTHER DEMO (giả)`), 'Chọn chuyển khoản để xem QR, sau đó thanh toán đơn đó bằng ví'],
    ['Hoàn tiền giải đã hủy', `${email('btc.saigon')}, ${email('runner05')}, ${email('runner09')}`, planned('B CANCELLED, 2 vé 60.000đ chưa hoàn; ví mỗi runner 140.000đ', `B ${finalB?.status || 'chưa có'}; ${pendingRefunds} vé chờ hoàn, ${refunded} đã hoàn`), 'Chủ giải bấm Hoàn tiền vé; mỗi runner nhận 60.000đ'],
    ['Nhận xử lý rút tiền', `${email('runner10')}, Super Admin`, planned('Rút 50.000đ PENDING, tài khoản giả; ví còn 150.000đ', `${finalWithdrawal?.status || 'chưa có yêu cầu'} 50.000đ; Vietcombank / 0000000000 / RUNFURTHER DEMO TAI KHOAN GIA`), 'Super Admin bấm Nhận xử lý trong tab Rút tiền'],
  ];
  log('\nluồng demo | tài khoản | dữ liệu đã chuẩn bị | thao tác gợi ý khi demo');
  for (const row of table) log(row.join(' | '));
  log('Yêu cầu runner02 đã gửi trước hạn: sau 10 phút vẫn duyệt được nếu giải còn nhận thanh toán và còn suất; không tạo lại đơn này khi chạy lại.');
  return { mode: apply ? 'APPLY' : 'DRY_RUN', steps, table };
}

if (require.main === module) {
  require('dotenv').config();
  const apply = process.argv.includes('--apply');
  process.env.JWT_SECRET ||= crypto.randomBytes(32).toString('hex');
  let server;
  (async () => {
    await connectDemoDatabase(process.env.MONGODB_URI);
    console.log(`${apply ? 'APPLY' : 'DRY_RUN'} trên DB "${mongoose.connection.name}" tại ${mongoose.connection.host}:${mongoose.connection.port}`);
    const { app } = require('../src/backend/server');
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    await seedDemoMoney({ apply, base: `http://127.0.0.1:${server.address().port}/api`, password: process.env.DEMO_PASSWORD, adminEmail: process.env.SEED_ADMIN_EMAIL, adminPassword: process.env.SEED_ADMIN_PASSWORD });
    if (!apply) console.log('Chạy thử: chưa ghi gì. Xem kế hoạch, rồi chạy lại với --apply.');
  })().catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(async () => { if (server?.listening) await new Promise(resolve => server.close(resolve)); await mongoose.disconnect(); });
}

module.exports = { seedDemoMoney, connectDemoDatabase };
