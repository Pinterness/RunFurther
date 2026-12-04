// Dùng DB trong bộ nhớ để chứng minh tiền chỉ đi qua API và lần chạy sau không cộng tiền lần nữa.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
process.env.JWT_SECRET = 'isolated-demo-money-test-secret';
process.env.SEPAY_CONNECTIONS = '[]';
process.env.WALLET_TOPUP_RATE_LIMIT = '1000';
const { app } = require('../src/backend/server');
const { createBackendHarness } = require('./helpers/backendHarness');
const platform = require('../scripts/seedDemoPlatform');
const { seedDemoMoney, connectDemoDatabase } = require('../scripts/seedDemoMoney');
const User = require('../src/backend/models/User');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const Booking = require('../src/backend/models/Booking');
const Registration = require('../src/backend/models/Registration');
const MarketplaceListing = require('../src/backend/models/MarketplaceListing');
const PaymentRequest = require('../src/backend/models/PaymentRequest');
const WithdrawalRequest = require('../src/backend/models/WithdrawalRequest');
const Wallet = require('../src/backend/models/Wallet');
const Ledger = require('../src/backend/models/Ledger');
const Refund = require('../src/backend/models/Refund');
const PlatformSetting = require('../src/backend/models/PlatformSetting');

const harness = createBackendHarness({ app, dbName: 'runfurther_dev', monitorCommands: true });
const PASSWORD = 'mat-khau-demo-tien-thu';
const ADMIN = { email: 'quan-tri-tien@test.local', password: 'mat-khau-admin-tien-thu' };
const NOW = new Date();
const DAY = 86400000;
const A = 'demo-chay-vi-cong-dong-2027';
const B = 'demo-ven-song-han-10k-2027';
const KEYS = ['btc.hanoi', 'btc.saigon', ...Array.from({ length: 12 }, (_, i) => 'runner' + String(i + 1).padStart(2, '0'))];
const BANK = { bankBin: '970436', bankName: 'Vietcombank', accountNo: '0000000000', accountName: 'RUNFURTHER DEMO' };
const WRITES = new Set(['insert', 'update', 'delete', 'findAndModify', 'create', 'createIndexes', 'drop', 'commitTransaction', 'bulkWrite']);
const user = key => User.findOne({ email: `demo.${key}@example.com` }).lean();
const event = slug => Event.findOne({ slug }).lean();
const options = extra => ({ base: harness.baseUrl(), password: PASSWORD, adminEmail: ADMIN.email, adminPassword: ADMIN.password, now: NOW, log: () => {}, ...extra });
const as = account => ({ token: jwt.sign({ sub: String(account._id) }, process.env.JWT_SECRET) });

before(async () => {
  await harness.start();
  const hash = await bcrypt.hash(PASSWORD, 4);
  // Chỉ fixture được ghi model: các tài khoản và tổ chức này là điều kiện mà seed nền tảng đã tạo.
  for (const key of KEYS) {
    const fixture = platform.ACCOUNTS.find(item => item.key === key);
    await User.create({ email: fixture.email, fullName: fixture.fullName, passwordHash: hash });
  }
  for (const org of platform.ORGS) {
    const owner = await user(org.owner);
    await Organization.create({ slug: org.slug, name: org.name, ownerId: owner._id });
    await OrganizerApplication.create({ userId: owner._id, organizationName: org.name, phone: '0000000000', description: 'Fixture quyền tổ chức để kiểm luồng tiền.', status: 'APPROVED' });
  }
  await User.create({ email: ADMIN.email, fullName: 'Quản trị tiền thử', passwordHash: await bcrypt.hash(ADMIN.password, 4), systemRole: 'SUPER_ADMIN' });
});
after(harness.stop);

async function writesDuring(action) {
  const writes = [];
  const client = mongoose.connection.getClient();
  const onStart = item => { if (WRITES.has(item.commandName)) writes.push(item.commandName); };
  client.on('commandStarted', onStart);
  let outcome;
  try { outcome = await action(); } catch (error) { outcome = error; } finally { client.off('commandStarted', onStart); }
  return { outcome, writes };
}

async function rejectedWithoutWrites(extra, message) {
  const { outcome, writes } = await writesDuring(() => seedDemoMoney(options({ apply: true, ...extra })));
  assert.ok(outcome instanceof Error, 'Phải dừng trước khi tạo dữ liệu không hợp lệ');
  assert.match(outcome.message, message);
  assert.deepEqual(writes, [], 'Không để lại một phần tiền hoặc dữ liệu khi kiểm tra trước thất bại');
}

async function snapshot() {
  const models = [User, Organization, OrganizerApplication, Event, EventCategory, Booking, Registration, MarketplaceListing, PaymentRequest, WithdrawalRequest, Wallet, Ledger, Refund, PlatformSetting];
  return {
    counts: Object.fromEntries(await Promise.all(models.map(async model => [model.modelName, await model.countDocuments()]))),
    wallets: await Wallet.find().select('userId balance lockedBalance').sort({ userId: 1 }).lean(),
  };
}

test('rào DB dùng lại của seed nền tảng, vì không được kết nối nhầm host hoặc database', async () => {
  assert.equal(connectDemoDatabase, platform.connectDemoDatabase);
  let connected = 0;
  const connect = async (_uri, settings) => { connected++; assert.deepEqual(settings, { autoIndex: false, autoCreate: false }); };
  for (const uri of [undefined, '', 'mongodb+srv://example.invalid/runfurther_dev', 'mongodb://example.invalid/runfurther_dev', 'mongodb://127.0.0.1/production', 'mongodb://localhost/runfurther_dev?dbName=production', 'mongodb://localhost.evil.invalid/runfurther_dev', 'mongodb://127.0.0.1,example.invalid/runfurther_dev', 'mongodb://localhost/runfurther_dev#production']) {
    await assert.rejects(connectDemoDatabase(uri, { connect }), /Chỉ cho phép/);
  }
  assert.equal(connected, 0);
  for (const uri of ['mongodb://127.0.0.1:27017/runfurther_dev?replicaSet=rs0', 'mongodb://localhost/runfurther_dev']) await connectDemoDatabase(uri, { connect });
  assert.equal(connected, 2);
});

test('gọi hàm trực tiếp vẫn chặn DB sai và API ngoài máy, vì không chỉ CLI mới có thể ghi', async () => {
  const name = mongoose.connection.name;
  try {
    mongoose.connection.name = 'production';
    await rejectedWithoutWrites({}, /Chỉ cho phép/);
  } finally { mongoose.connection.name = name; }
  await rejectedWithoutWrites({ base: 'https://example.invalid/api' }, /Chỉ cho phép API dev/);
});

test('thiếu dù chỉ runner12 cũng dừng trước khi nạp cho runner03, vì cần đủ bộ nền tảng', async () => {
  const runner = await user('runner12');
  await User.updateOne({ _id: runner._id }, { $set: { email: 'tam-thieu-runner12@example.com' } });
  try {
    for (const apply of [false, true]) await rejectedWithoutWrites({ apply }, /chạy node scripts\/seedDemoPlatform\.js --apply trước/);
  } finally { await User.updateOne({ _id: runner._id }, { $set: { email: runner.email } }); }
});

test('thiếu tổ chức hoặc tổ chức thuộc người khác thì dừng, vì không được dựng giải nhầm chủ', async () => {
  const org = await Organization.findOne({ slug: platform.ORGS[1].slug }).lean();
  await Organization.updateOne({ _id: org._id }, { $set: { slug: 'tam-thieu-to-chuc' } });
  try { await rejectedWithoutWrites({}, /chạy node scripts\/seedDemoPlatform\.js --apply trước/); }
  finally { await Organization.updateOne({ _id: org._id }, { $set: { slug: org.slug } }); }
  await Organization.updateOne({ _id: org._id }, { $set: { ownerId: (await user('runner12'))._id } });
  try { await rejectedWithoutWrites({}, /thuộc tài khoản khác/); }
  finally { await Organization.updateOne({ _id: org._id }, { $set: { ownerId: org.ownerId } }); }
});

test('kiểm hết mật khẩu, tài khoản bị khóa và Super Admin trước khi ghi, vì lỗi cuối danh sách không được để lại tiền', async () => {
  for (const extra of [{ password: 'ngan' }, { password: undefined }, { adminPassword: undefined }, { adminPassword: 'sai-mat-khau-admin' }, { adminEmail: 'demo.runner12@example.com', adminPassword: PASSWORD }]) {
    await rejectedWithoutWrites(extra, /DEMO_PASSWORD|Super Admin/);
  }
  const runner = await User.findOne({ email: 'demo.runner12@example.com' }).select('+passwordHash').lean();
  await User.updateOne({ _id: runner._id }, { $set: { passwordHash: await bcrypt.hash('mat-khau-nguoi-khac', 4) } });
  try { await rejectedWithoutWrites({}, /demo\.runner12@example\.com.*DEMO_PASSWORD/); }
  finally { await User.updateOne({ _id: runner._id }, { $set: { passwordHash: runner.passwordHash } }); }
  await User.updateOne({ _id: runner._id }, { $set: { mustChangePassword: true } });
  try { await rejectedWithoutWrites({}, /runner12/); }
  finally { await User.updateOne({ _id: runner._id }, { $set: { mustChangePassword: false } }); }
});

test('slug trùng người khác hoặc giải bị kiểm duyệt thì dừng trước khi ghi, vì không ghi đè giải có sẵn', async () => {
  const owner = await user('btc.hanoi');
  const org = await Organization.findOne({ ownerId: owner._id });
  const item = await Event.create({ slug: A, name: 'Giải đã có', createdBy: (await user('runner12'))._id, organizerId: org._id,
    dateInfo: { registrationStart: new Date(NOW - DAY), registrationEnd: new Date(+NOW + DAY), raceDate: new Date(+NOW + 50 * DAY) }, location: { city: 'Hà Nội', venue: 'Thống Nhất' } });
  try {
    await rejectedWithoutWrites({}, /demo-chay-vi-cong-dong-2027.*thuộc tài khoản khác/);
    // createdBy là immutable; chỉ fixture dùng collection để giả lập giải do đúng chủ tạo nhưng bị ẩn.
    await Event.collection.updateOne({ _id: item._id }, { $set: { createdBy: owner._id, 'moderation.state': 'HIDDEN' } });
    await rejectedWithoutWrites({}, /kiểm duyệt|bị ẩn/);
  } finally { await Event.deleteOne({ _id: item._id }); }
});

test('chạy thử chỉ đọc và in bảng tiếng Việt, vì xem kế hoạch không cần mật khẩu hay tạo ví', async () => {
  const beforeState = await snapshot();
  const lines = [];
  const fetchBefore = global.fetch;
  const requests = [];
  global.fetch = (url, init) => { requests.push(String(url)); return fetchBefore(url, init); };
  let attempt;
  try { attempt = await writesDuring(() => seedDemoMoney(options({ password: undefined, adminEmail: undefined, adminPassword: undefined, log: line => lines.push(line) }))); }
  finally { global.fetch = fetchBefore; }
  assert.equal(attempt.outcome instanceof Error, false, attempt.outcome?.message);
  assert.equal(attempt.outcome.mode, 'DRY_RUN');
  assert.deepEqual(attempt.writes, []);
  assert.deepEqual(requests, [], 'Không gọi GET /wallet vì chính endpoint này tạo ví');
  assert.deepEqual(await snapshot(), beforeState);
  const output = lines.join('\n');
  assert.match(output, /luồng demo\s*\|\s*tài khoản\s*\|\s*dữ liệu đã chuẩn bị\s*\|\s*thao tác gợi ý khi demo/i);
  for (const key of ['runner01', 'runner02', 'runner03', 'runner04', 'runner05', 'runner09', 'runner10', 'runner12']) assert.ok(output.includes(`demo.${key}@example.com`), key);
  assert.ok(!output.includes(PASSWORD) && !output.includes(ADMIN.password));
});

test('nạp bị ngắt trước duyệt thì chạy lại dùng đúng yêu cầu cũ, vì không được tạo hai khoản tiền', async () => {
  const fetchBefore = global.fetch;
  global.fetch = (url, init) => {
    if (/\/api\/admin\/payments\/[^/]+\/review$/.test(String(url))) throw new Error('Giả lập mất mạng trước duyệt nạp');
    return fetchBefore(url, init);
  };
  try { await assert.rejects(seedDemoMoney(options({ apply: true })), /Giả lập mất mạng/); }
  finally { global.fetch = fetchBefore; }
  assert.equal(await PaymentRequest.countDocuments({ kind: 'TOPUP' }), 1);
  assert.equal(await PaymentRequest.countDocuments({ kind: 'TOPUP', status: 'PENDING' }), 1);
  assert.equal(await Ledger.countDocuments(), 0);
});

test('chạy thật dựng đủ tiền, vé, QR, tin rao và rút tiền; chạy hai lần giữ nguyên số dư và số bản ghi', async () => {
  const lines = [], requests = [];
  const fetchBefore = global.fetch;
  global.fetch = (url, init) => { requests.push({ url: String(url), method: init?.method || 'GET' }); return fetchBefore(url, init); };
  let first;
  try { first = await seedDemoMoney(options({ apply: true, log: line => lines.push(line) })); }
  finally { global.fetch = fetchBefore; }
  assert.equal(first.mode, 'APPLY');
  const a = await event(A), b = await event(B);
  assert.equal(a.name, 'Chạy Vì Cộng Đồng Hà Nội 2027');
  assert.equal(a.status, 'REGISTRATION_OPEN');
  assert.equal(a.location.city, 'Hà Nội');
  assert.equal(a.location.venue, 'Công viên Thống Nhất');
  assert.equal(String(a.createdBy), String((await user('btc.hanoi'))._id));
  assert.equal(String(b.createdBy), String((await user('btc.saigon'))._id));
  assert.equal(b.name, 'Ven Sông Hàn 10K 2027');
  assert.equal(b.location.city, 'Đà Nẵng');
  assert.equal(b.status, 'CANCELLED');
  for (const [item, days] of [[a, 50], [b, 45]]) {
    assert.equal(+item.dateInfo.raceDate, +platform.vnAt(NOW, days, '05:00'));
    assert.ok(item.dateInfo.registrationStart < NOW && item.dateInfo.registrationEnd > NOW);
  }
  assert.equal(a.bankTransferEnabled, true);
  assert.deepEqual(a.bankAccountInfo, BANK);
  assert.deepEqual((await EventCategory.find({ eventId: a._id }).sort({ distance: 1 }).lean()).map(c => [c.code, c.price, c.quotaTotal, c.quotaSold, c.quotaHold]), [['5K', 50000, 50, 1, 1], ['10K', 80000, 50, 2, 0]]);
  assert.deepEqual((await EventCategory.find({ eventId: b._id }).lean()).map(c => [c.code, c.price, c.quotaTotal, c.quotaSold, c.quotaHold]), [['10K', 60000, 40, 2, 0]]);

  for (const [key, balance] of Object.entries({ runner03: 250000, runner12: 300000, runner10: 150000, runner04: 120000, runner05: 140000, runner09: 140000, runner01: 0, runner02: 0 })) {
    const wallet = await Wallet.findOne({ userId: (await user(key))._id }).lean();
    assert.equal(wallet?.balance ?? 0, balance, key);
    assert.equal(wallet?.lockedBalance ?? 0, 0, key);
  }
  const admin = await User.findOne({ email: ADMIN.email }).lean();
  const topups = await PaymentRequest.find({ kind: 'TOPUP' }).lean();
  assert.equal(topups.length, 6);
  assert.deepEqual(topups.map(p => p.amount).sort((x, y) => x - y), [200000, 200000, 200000, 200000, 300000, 300000]);
  assert.ok(topups.every(p => p.status === 'APPROVED' && p.amount === p.receivedAmount && String(p.reviewedBy) === String(admin._id) && p.bankReference.startsWith('DEMO-MONEY-') && p.reviewNote.includes('giả')));
  assert.equal(await Ledger.countDocuments({ referenceType: 'TOPUP', type: 'CREDIT' }), 6);
  assert.equal(await Booking.countDocuments(), 6);
  assert.equal(await Registration.countDocuments(), 5);
  for (const [key, slug, code, method, status] of [['runner03', A, '5K', 'WALLET', 'CONFIRMED'], ['runner01', A, '10K', 'VIETQR', 'CONFIRMED'], ['runner04', A, '10K', 'WALLET', 'PENDING_TRANSFER'], ['runner05', B, '10K', 'WALLET', 'CONFIRMED'], ['runner09', B, '10K', 'WALLET', 'CONFIRMED']]) {
    const reg = await Registration.findOne({ userId: (await user(key))._id, eventId: (await event(slug))._id }).populate('categoryId').lean();
    assert.ok(reg, key);
    assert.equal(reg.status, status, key);
    assert.equal(reg.categoryId.code, code);
    assert.equal(reg.payment.paymentMethod, method);
    assert.equal(reg.payment.paidAmount, reg.categoryId.price);
    assert.equal(reg.logistics.hasCheckedIn, false);
    assert.equal(reg.logistics.raceKitIssued, false);
  }
  const runner12 = await user('runner12');
  assert.equal(await Booking.countDocuments({ userId: runner12._id, eventId: a._id }), 0);
  assert.equal(await Registration.countDocuments({ userId: runner12._id, eventId: a._id }), 0);
  const runner02 = await user('runner02');
  const hold = await Booking.findOne({ userId: runner02._id, eventId: a._id }).lean();
  assert.equal(hold.status, 'HOLD');
  assert.equal(hold.paymentMethod, 'VIETQR');
  const pending = await PaymentRequest.findOne({ bookingId: hold._id }).lean();
  assert.equal(pending.status, 'PENDING');
  assert.ok(pending.submittedAt);
  assert.equal(pending.reviewedAt, undefined);
  const qr = await harness.request('/bookings/' + hold._id, { as: as(runner02) });
  assert.equal(qr.status, 200);
  assert.match(qr.body.vietQrUrl, /970436-0000000000/);
  assert.equal(qr.body.transferBlocked, false);
  const listings = await MarketplaceListing.find().lean();
  assert.equal(listings.length, 1);
  assert.equal(listings[0].status, 'ACTIVE');
  assert.equal(listings[0].listingType, 'BIB_TRANSFER');
  assert.equal(listings[0].price, 80000);
  assert.ok(listings[0].price <= Math.floor(listings[0].originalPrice * 1.1));
  assert.equal(String(listings[0].sellerId), String((await user('runner04'))._id));
  assert.equal(listings[0].buyerId ?? null, null);
  const withdrawals = await WithdrawalRequest.find().lean();
  assert.equal(withdrawals.length, 1);
  assert.equal(String(withdrawals[0].userId), String((await user('runner10'))._id));
  assert.equal(withdrawals[0].amount, 50000);
  assert.equal(withdrawals[0].status, 'PENDING');
  assert.equal(withdrawals[0].claimedBy, undefined);
  assert.equal(withdrawals[0].bank.accountNumber, '0000000000');
  assert.match(withdrawals[0].bank.accountName, /GIA|GIẢ/);
  assert.equal(await Refund.countDocuments(), 0, 'Giữ nguyên nút hoàn tiền cho buổi demo');
  assert.ok(requests.some(r => r.url.endsWith('/api/bookings/hold') && r.method === 'POST'));
  assert.ok(requests.some(r => r.url.endsWith('/api/marketplace') && r.method === 'POST'));
  assert.ok(requests.some(r => r.url.endsWith('/api/withdrawals') && r.method === 'POST'));
  assert.ok(!lines.join('\n').includes(PASSWORD) && !lines.join('\n').includes(ADMIN.password));
  assert.match(lines.join('\n'), /10 phút.*còn suất/);

  const beforeState = await snapshot();
  const again = await writesDuring(() => seedDemoMoney(options({ apply: true })));
  assert.equal(again.outcome instanceof Error, false, again.outcome?.message);
  assert.deepEqual(again.writes, [], 'Đã đủ dữ liệu thì không gọi cả những API đọc có ghi ngầm');
  assert.deepEqual(await snapshot(), beforeState);
  assert.ok(again.outcome.steps.every(step => step.result === 'đã có, bỏ qua'), JSON.stringify(again.outcome.steps));
});

test('lệnh nạp của seed đã bị từ chối thì dừng trước ghi, vì không tự đổi khóa để nạp bù', async () => {
  const payment = await PaymentRequest.findOne({ userId: (await user('runner12'))._id, kind: 'TOPUP' }).lean();
  await PaymentRequest.updateOne({ _id: payment._id }, { $set: { status: 'REJECTED' } });
  try { await rejectedWithoutWrites({}, /runner12.*từ chối/); }
  finally { await PaymentRequest.updateOne({ _id: payment._id }, { $set: { status: payment.status } }); }
});

test('vé có sẵn phải đúng cự ly và cách trả tiền, vì không được báo sẵn sàng cho nhầm luồng hoàn tiền', async () => {
  const registration = await Registration.findOne({ userId: (await user('runner03'))._id, eventId: (await event(A))._id }).lean();
  await Registration.updateOne({ _id: registration._id }, { $set: { 'payment.paymentMethod': 'VIETQR' } });
  try { await rejectedWithoutWrites({}, /runner03.*khác.*demo/); }
  finally { await Registration.updateOne({ _id: registration._id }, { $set: { 'payment.paymentMethod': registration.payment.paymentMethod } }); }
  const otherCategory = await EventCategory.findOne({ eventId: registration.eventId, code: '10K' }).lean();
  await Registration.updateOne({ _id: registration._id }, { $set: { categoryId: otherCategory._id } });
  try { await rejectedWithoutWrites({}, /runner03.*khác.*demo/); }
  finally { await Registration.updateOne({ _id: registration._id }, { $set: { categoryId: registration.categoryId } }); }
});

test('tin rao có sẵn phải đúng giá và người bán, vì runner10 cần mua đúng vé demo 80.000đ', async () => {
  const listing = await MarketplaceListing.findOne().lean();
  await MarketplaceListing.updateOne({ _id: listing._id }, { $set: { price: 81000 } });
  try { await rejectedWithoutWrites({}, /Tin rao.*khác.*demo/); }
  finally { await MarketplaceListing.updateOne({ _id: listing._id }, { $set: { price: listing.price } }); }
});

test('đơn đã báo chuyển khoản vẫn duyệt được sau 10 phút nếu còn suất, nên chạy lại không tạo giữ chỗ mới', async () => {
  const runner = await user('runner02'), a = await event(A);
  const booking = await Booking.findOne({ userId: runner._id, eventId: a._id }).lean();
  const payment = await PaymentRequest.findOne({ bookingId: booking._id }).lean();
  // Dời cả mốc tạo và hạn của fixture để mô phỏng thời gian trôi, không đợi 10 phút và không đổi nghiệp vụ.
  await Booking.collection.updateOne({ _id: booking._id }, { $set: { createdAt: new Date(Date.now() - 21 * 60000), expiresAt: new Date(Date.now() - 11 * 60000) } });
  await PaymentRequest.collection.updateOne({ _id: payment._id }, { $set: { createdAt: new Date(Date.now() - 20 * 60000), submittedAt: new Date(Date.now() - 20 * 60000) } });
  const beforeState = await snapshot();
  const again = await writesDuring(() => seedDemoMoney(options({ apply: true })));
  assert.equal(again.outcome instanceof Error, false, again.outcome?.message);
  assert.deepEqual(again.writes, []);
  assert.deepEqual(await snapshot(), beforeState);
  const reviewed = await harness.request(`/admin/events/${a._id}/payments/${payment._id}/review`, { method: 'POST', as: as(await user('btc.hanoi')), body: { status: 'APPROVED', bankReference: 'DEMO-MONEY-TEST-LATE', reviewNote: 'Giao dịch giả để kiểm duyệt trễ.' } });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
  assert.equal((await Booking.findById(booking._id).lean()).status, 'PAID');
  assert.equal((await Registration.findOne({ userId: runner._id, eventId: a._id }).lean()).status, 'CONFIRMED');
});

test('các nút demo dùng được thật: hoàn ví không khóa, hoàn chuyển khoản bị khóa, mua BIB và nhận rút tiền', async () => {
  const a = await event(A), b = await event(B);
  for (const [key, amount, lockedAmount] of [['runner03', 50000, 0], ['runner01', 80000, 80000]]) {
    const runner = await user(key);
    const booking = await Booking.findOne({ userId: runner._id, eventId: a._id }).lean();
    const preview = await harness.request(`/bookings/${booking._id}/cancel-preview`, { as: as(runner) });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.amount, amount);
    assert.equal(preview.body.lockedAmount, lockedAmount);
    const result = await harness.request(`/bookings/${booking._id}/cancel`, { method: 'POST', as: as(runner), body: { expectedStatus: 'PAID' } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.refund.amount, amount);
    assert.equal(result.body.wallet.lockedBalance, lockedAmount);
  }
  const buyer = await user('runner10');
  const listing = await MarketplaceListing.findOne().lean();
  const bought = await harness.request(`/marketplace/${listing._id}/buy`, { method: 'POST', as: as(buyer), body: { newRunnerProfile: { fullName: buyer.fullName, email: buyer.email, phone: '0000000000', birthday: '1994-07-09', nationality: 'Việt Nam', shirtSize: 'M' } } });
  assert.equal(bought.status, 200, JSON.stringify(bought.body));
  assert.equal((await MarketplaceListing.findById(listing._id).lean()).status, 'SOLD');
  assert.equal((await Wallet.findOne({ userId: buyer._id }).lean()).balance, 70000);
  const runner12 = await user('runner12');
  const category = await EventCategory.findOne({ eventId: a._id, code: '10K' }).lean();
  const qrHold = await harness.request('/bookings/hold', { method: 'POST', as: as(runner12), body: { eventId: String(a._id), categoryId: String(category._id), paymentMethod: 'VIETQR', runnerInfo: { fullName: runner12.fullName, email: runner12.email, phone: '0000000000', birthday: '2001-05-26', nationality: 'Việt Nam' } } });
  assert.equal(qrHold.status, 201, JSON.stringify(qrHold.body));
  assert.match(qrHold.body.vietQrUrl, /970436-0000000000/);
  const paidWithWallet = await harness.request(`/bookings/${qrHold.body.booking._id}/confirm`, { method: 'POST', as: as(runner12), body: { paymentMethod: 'WALLET' } });
  assert.equal(paidWithWallet.status, 200, JSON.stringify(paidWithWallet.body));
  assert.equal((await Wallet.findOne({ userId: runner12._id }).lean()).balance, 220000);
  const refundAll = await harness.request(`/admin/events/${b._id}/refund-all`, { method: 'POST', as: as(await user('btc.saigon')), body: {} });
  assert.equal(refundAll.status, 200, JSON.stringify(refundAll.body));
  assert.equal(refundAll.body.refunded, 2);
  const withdrawal = await WithdrawalRequest.findOne().lean();
  const claimed = await harness.request(`/withdrawals/admin/${withdrawal._id}/claim`, { method: 'POST', as: as(await User.findOne({ email: ADMIN.email }).lean()), body: {} });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  assert.equal((await WithdrawalRequest.findById(withdrawal._id).lean()).status, 'PROCESSING');
  const beforeState = await snapshot();
  const again = await writesDuring(() => seedDemoMoney(options({ apply: true })));
  assert.equal(again.outcome instanceof Error, false, again.outcome?.message);
  assert.deepEqual(again.writes, [], 'Không tự mua lại vé đã hủy hay nạp bù phần đã tiêu trong demo');
  assert.deepEqual(await snapshot(), beforeState);
});
