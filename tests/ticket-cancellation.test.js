// P24 · Hủy vé và hoàn tiền vào ví: tự hủy vé, hoàn cả giải bị hủy, hủy đơn giữ chỗ, tiền thừa SePay.
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-ticket-cancellation-secret';

const { app } = require('../src/backend/server');
const ERROR_CODES = require('../src/backend/lib/errorCodes');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Booking = require('../src/backend/models/Booking');
const Registration = require('../src/backend/models/Registration');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const Wallet = require('../src/backend/models/Wallet');
const Ledger = require('../src/backend/models/Ledger');
const RunPoints = require('../src/backend/models/RunPoints');
const Refund = require('../src/backend/models/Refund');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_ticket_cancellation' });
const { createUser, request } = harness;

before(harness.start);
after(harness.stop);

let seq = 0;
const DAY = 86400000;

// Một giải đang mở bán, ngày chạy cách hôm nay raceInDays ngày, có một cự ly 21K giá 100.000đ.
async function openEvent({ raceInDays = 30, price = 100000, quota = 50 } = {}) {
  const owner = await createUser();
  const org = await Organization.create({ name: 'BTC thử', slug: 'btc-huy-' + (++seq), ownerId: owner.id });
  await OrganizerApplication.create({ userId: owner.id, organizationName: 'BTC thử', phone: '0900000000', description: 'Thử', status: 'APPROVED' });
  const event = await Event.create({
    slug: 'giai-huy-' + (++seq), name: 'Giải thử hủy vé', createdBy: owner.id, organizerId: org._id, status: 'REGISTRATION_OPEN',
    dateInfo: { registrationStart: new Date(Date.now() - DAY), registrationEnd: new Date(Date.now() + DAY), raceDate: new Date(Date.now() + raceInDays * DAY) },
    location: { city: 'Huế', venue: 'Công viên' },
    bankAccountInfo: { bankBin: '970422', bankName: 'MBBank', accountNo: '123456789', accountName: 'BTC THU' },
  });
  const category = await EventCategory.create({ eventId: event._id, code: '21K', name: 'Bán marathon', distance: 21, price, quotaTotal: quota });
  await EventAccount.create({ eventId: event._id, userId: owner.id, employeeName: 'Chủ giải', accountType: 'EVENT_ADMIN', loginCode: 'OWNER' + (++seq), createdBy: owner.id });
  return { owner, event, category };
}

const runnerInfo = { fullName: 'Người chạy', email: 'nguoichay@test.local', phone: '0900000000', birthday: '1995-04-12', nationality: 'Việt Nam' };

// Giữ chỗ rồi trả bằng ví; trả về id đơn.
async function buyWithWallet(user, f, { usePoints = false } = {}) {
  const held = await request('/bookings/hold', { method: 'POST', as: user, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod: 'WALLET', usePoints } });
  assert.equal(held.status, 201, JSON.stringify(held.body));
  const paid = await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: user, body: { paymentMethod: 'WALLET' } });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  return held.body.booking._id;
}

// Giữ chỗ, báo đã chuyển khoản, rồi chủ giải duyệt khoản chuyển: đơn được trả bằng VIETQR (tiền nằm ở ngân hàng chủ giải).
async function buyWithTransfer(user, f) {
  const held = await request('/bookings/hold', { method: 'POST', as: user, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod: 'VIETQR' } });
  assert.equal(held.status, 201, JSON.stringify(held.body));
  const sent = await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: user, body: { paymentMethod: 'VIETQR' } });
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  const reviewed = await request('/admin/events/' + f.event._id + '/payments/' + sent.body.paymentRequest._id + '/review', {
    method: 'POST', as: f.owner, body: { status: 'APPROVED', bankReference: 'FT' + Date.now() + (++seq) },
  });
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
  return held.body.booking._id;
}

const cancel = (user, bookingId) => request('/bookings/' + bookingId + '/cancel', { method: 'POST', as: user });
const walletOf = async user => Wallet.findOne({ userId: user.id }).lean();

describe('Task 1 · Người chạy tự hủy vé đã trả và được hoàn vào ví', () => {
  it('hủy thành công: số dư ví tăng đúng số đã trả, đơn và vé chuyển sang CANCELLED, trả lại suất', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(runner, f);
    assert.equal((await walletOf(runner)).balance, 400000);
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.refund.amount, 100000);
    assert.equal((await walletOf(runner)).balance, 500000);
    assert.equal((await Booking.findById(bookingId)).status, 'CANCELLED');
    assert.equal((await Registration.findOne({ 'payment.bookingId': bookingId })).status, 'CANCELLED');
    assert.equal((await EventCategory.findById(f.category._id)).quotaSold, 0);
    const credit = await Ledger.findOne({ idempotencyKey: 'refund:' + bookingId }).lean();
    assert.equal(credit.type, 'CREDIT');
    assert.equal(credit.amount, 100000);
  });

  it('năm lần bấm hủy cùng lúc chỉ ghi đúng một lần hoàn tiền', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(runner, f);
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => cancel(runner, bookingId)));
    assert.ok(results.every(r => r.status === 200), JSON.stringify(results.map(r => [r.status, r.body.code])));
    assert.equal(await Ledger.countDocuments({ idempotencyKey: 'refund:' + bookingId }), 1);
    assert.equal(await Refund.countDocuments({ bookingId }), 1);
    assert.equal((await walletOf(runner)).balance, 500000);
    assert.equal((await EventCategory.findById(f.category._id)).quotaSold, 0);
  });

  it('bấm hủy lần hai sau khi đã hủy trả lại đúng lần hoàn cũ, không cộng thêm', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(runner, f);
    const first = await cancel(runner, bookingId), second = await cancel(runner, bookingId);
    assert.equal(second.status, 200);
    assert.equal(second.body.alreadyCancelled, true);
    assert.equal(second.body.refund._id, first.body.refund._id);
    assert.equal((await walletOf(runner)).balance, 500000);
  });

  it('còn dưới 7 ngày tới ngày chạy thì không tự hủy được', async () => {
    const f = await openEvent({ raceInDays: 5 }), runner = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(runner, f);
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.CANCEL_DEADLINE_PASSED);
    assert.equal((await walletOf(runner)).balance, 400000);
  });

  it('giải đã bị hủy thì người chạy tự hủy được dù đã quá hạn', async () => {
    const f = await openEvent({ raceInDays: 3 }), runner = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(runner, f);
    await Event.updateOne({ _id: f.event._id }, { $set: { status: 'CANCELLED' } });
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.refund.reason, 'EVENT_CANCELLED');
    assert.equal((await walletOf(runner)).balance, 500000);
  });

  it('người khác không hủy được đơn không phải của mình', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 }), other = await createUser();
    const bookingId = await buyWithWallet(runner, f);
    const result = await cancel(other, bookingId);
    assert.equal(result.status, 404);
    assert.equal((await Booking.findById(bookingId)).status, 'PAID');
  });

  it('vé đã check-in thì không hủy được', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(runner, f);
    await Registration.updateOne({ 'payment.bookingId': bookingId }, { $set: { status: 'CHECKED_IN', 'logistics.hasCheckedIn': true } });
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.TICKET_USED);
  });

  it('vé đang rao bán trên marketplace thì không hủy được', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(runner, f);
    const registration = await Registration.findOne({ 'payment.bookingId': bookingId });
    const listed = await request('/marketplace', { method: 'POST', as: runner, body: { listingType: 'BIB_TRANSFER', registrationId: registration._id, title: 'Nhượng vé 21K', price: 100000 } });
    assert.equal(listed.status, 201, JSON.stringify(listed.body));
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.TICKET_LISTED);
  });

  it('vé đã bán lại: người bán không hủy được, người đang giữ vé cũng không tự hủy được', async () => {
    const f = await openEvent(), seller = await createUser({ balance: 500000 }), buyer = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(seller, f);
    const registration = await Registration.findOne({ 'payment.bookingId': bookingId });
    const listed = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId: registration._id, title: 'Nhượng vé 21K', price: 110000 } });
    const bought = await request('/marketplace/' + listed.body.listing._id + '/buy', { method: 'POST', as: buyer, body: { newRunnerProfile: runnerInfo } });
    assert.equal(bought.status, 200, JSON.stringify(bought.body));
    const bySeller = await cancel(seller, bookingId);
    assert.equal(bySeller.status, 409);
    assert.equal(bySeller.body.code, ERROR_CODES.TICKET_TRANSFERRED);
    assert.equal((await cancel(buyer, bookingId)).status, 404);
    assert.equal((await Registration.findById(registration._id)).status, 'CONFIRMED');
  });

  it('đơn trả bằng chuyển khoản hoàn vào phần số dư bị khóa và ghi chủ giải còn nợ nền tảng', async () => {
    const f = await openEvent(), runner = await createUser();
    const bookingId = await buyWithTransfer(runner, f);
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const wallet = await walletOf(runner);
    assert.equal(wallet.balance, 100000);
    assert.equal(wallet.lockedBalance, 100000);
    const refund = await Refund.findOne({ bookingId }).lean();
    assert.equal(refund.lockedAmount, 100000);
    assert.equal(refund.organizerOwes, 100000);
    assert.equal(refund.settlement, 'OWED');
  });

  it('trả lại điểm đã dùng và thu lại điểm thưởng của đơn', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 });
    await RunPoints.create({ userId: runner.id, balance: 10, lifetimeEarned: 10 });
    const bookingId = await buyWithWallet(runner, f, { usePoints: true });
    // Dùng 10 điểm giảm 10.000đ, trả 90.000đ, được thưởng 1 điểm: còn 1 điểm.
    assert.equal((await RunPoints.findOne({ userId: runner.id })).balance, 1);
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.refund.amount, 90000);
    assert.equal((await RunPoints.findOne({ userId: runner.id })).balance, 10);
    assert.equal((await walletOf(runner)).balance, 500000);
  });

  it('điểm thưởng đã tiêu hết thì phần thiếu trừ vào tiền hoàn, 1.000đ mỗi điểm', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 });
    const bookingId = await buyWithWallet(runner, f);
    // Trả 100.000đ được thưởng 2 điểm; giả sử người chạy đã tiêu hết 2 điểm đó.
    await RunPoints.updateOne({ userId: runner.id }, { $set: { balance: 0 } });
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.refund.amount, 98000);
    assert.equal(result.body.refund.pointsShortfallDeducted, 2000);
    assert.equal((await RunPoints.findOne({ userId: runner.id })).balance, 0);
    assert.equal((await walletOf(runner)).balance, 498000);
  });

  it('mỗi tài khoản tự hủy tối đa 2 lần trong 90 ngày', async () => {
    const runner = await createUser({ balance: 1000000 });
    for (let i = 0; i < 2; i++) {
      const f = await openEvent();
      assert.equal((await cancel(runner, await buyWithWallet(runner, f))).status, 200);
    }
    const f = await openEvent();
    const third = await cancel(runner, await buyWithWallet(runner, f));
    assert.equal(third.status, 409);
    assert.equal(third.body.code, ERROR_CODES.CANCEL_LIMIT_REACHED);
  });

  it('hủy xong thì đặt lại vé cùng giải được', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 500000 });
    assert.equal((await cancel(runner, await buyWithWallet(runner, f))).status, 200);
    await buyWithWallet(runner, f);
    assert.equal(await Registration.countDocuments({ userId: runner.id, eventId: f.event._id, status: 'CONFIRMED' }), 1);
  });
});

describe('Task 2 · Tiền hoàn của đơn chuyển khoản chỉ dùng mua vé', () => {
  const BANK = { name: 'Vietcombank', accountNumber: '0123456789', accountName: 'NGUYEN VAN A' };

  // Người chạy mua vé bằng chuyển khoản rồi hủy: ví có 100.000đ, toàn bộ bị khóa.
  async function lockedRunner() {
    const f = await openEvent(), runner = await createUser();
    assert.equal((await cancel(runner, await buyWithTransfer(runner, f))).status, 200);
    return runner;
  }

  it('trang ví trả về phần số dư bị khóa', async () => {
    const runner = await lockedRunner();
    const wallet = await request('/wallet', { as: runner });
    assert.equal(wallet.status, 200);
    assert.equal(wallet.body.wallet.balance, 100000);
    assert.equal(wallet.body.wallet.lockedBalance, 100000);
  });

  it('không rút được tiền bị khóa về ngân hàng', async () => {
    const runner = await lockedRunner();
    const result = await request('/withdrawals', { method: 'POST', as: runner, body: { amount: 50000, bank: BANK } });
    assert.equal(result.status, 400);
    assert.equal(result.body.code, ERROR_CODES.WITHDRAW_INSUFFICIENT);
    assert.equal((await walletOf(runner)).balance, 100000);
  });

  it('chỉ rút được phần tiền thường khi ví có cả tiền thường và tiền bị khóa', async () => {
    const runner = await lockedRunner();
    await Wallet.updateOne({ userId: runner.id }, { $inc: { balance: 60000 } });
    const tooMuch = await request('/withdrawals', { method: 'POST', as: runner, body: { amount: 70000, bank: BANK } });
    assert.equal(tooMuch.status, 400);
    const ok = await request('/withdrawals', { method: 'POST', as: runner, body: { amount: 60000, bank: BANK } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const wallet = await walletOf(runner);
    assert.equal(wallet.balance, 100000);
    assert.equal(wallet.lockedBalance, 100000);
  });

  it('không mua được tin trên marketplace bằng tiền bị khóa', async () => {
    const f = await openEvent(), seller = await createUser({ balance: 500000 });
    const registration = await Registration.findOne({ 'payment.bookingId': await buyWithWallet(seller, f) });
    const listed = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId: registration._id, title: 'Nhượng vé 21K', price: 100000 } });
    const buyer = await lockedRunner();
    const result = await request('/marketplace/' + listed.body.listing._id + '/buy', { method: 'POST', as: buyer, body: { newRunnerProfile: runnerInfo } });
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.WALLET_LOCKED_FUNDS);
    assert.equal((await walletOf(buyer)).balance, 100000);
    assert.equal((await Registration.findById(registration._id)).userId.toString(), seller.id);
  });

  it('mua vé bằng ví thì tiêu tiền bị khóa trước và ghi lại vào đơn', async () => {
    const runner = await lockedRunner();
    await Wallet.updateOne({ userId: runner.id }, { $inc: { balance: 50000 } });
    const f = await openEvent();
    const bookingId = await buyWithWallet(runner, f);
    const wallet = await walletOf(runner);
    assert.equal(wallet.balance, 50000);
    assert.equal(wallet.lockedBalance, 0);
    assert.equal((await Booking.findById(bookingId)).walletLockedUsed, 100000);
  });

  it('hủy vé đã mua bằng tiền bị khóa thì tiền hoàn lại bị khóa, không biến thành tiền rút được', async () => {
    const runner = await lockedRunner();
    const f = await openEvent();
    const bookingId = await buyWithWallet(runner, f);
    assert.equal((await cancel(runner, bookingId)).status, 200);
    const wallet = await walletOf(runner);
    assert.equal(wallet.balance, 100000);
    assert.equal(wallet.lockedBalance, 100000);
    const refund = await Refund.findOne({ bookingId }).lean();
    assert.equal(refund.lockedAmount, 100000);
    assert.equal(refund.organizerOwes, 0);
  });
});

describe('Task 3 · Giải bị hủy: hoàn tiền tất cả vé bằng một nút', () => {
  const MarketplaceListing = require('../src/backend/models/MarketplaceListing');
  const cancelEvent = f => request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
  const refundAll = (f, as = f.owner) => request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as });
  const refundCredits = async f => {
    const bookingIds = await Booking.distinct('_id', { eventId: f.event._id });
    const rows = await Ledger.find({ idempotencyKey: { $in: bookingIds.map(id => 'refund:' + id) } }).lean();
    return { count: rows.length, total: rows.reduce((sum, row) => sum + row.amount, 0) };
  };

  // Ba người trả bằng ví và một người trả bằng chuyển khoản, rồi chủ giải hủy giải.
  async function cancelledEventWithTickets() {
    const f = await openEvent();
    const runners = [];
    for (let i = 0; i < 3; i++) {
      const runner = await createUser({ balance: 300000 });
      runners.push({ runner, bookingId: await buyWithWallet(runner, f) });
    }
    const payer = await createUser();
    runners.push({ runner: payer, bookingId: await buyWithTransfer(payer, f) });
    const cancelled = await cancelEvent(f);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    return { f, runners };
  }

  it('giải chưa hủy thì không hoàn tất cả được', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    await buyWithWallet(runner, f);
    const result = await refundAll(f);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.EVENT_NOT_CANCELLED);
    assert.equal((await walletOf(runner)).balance, 200000);
  });

  it('hoàn mọi vé đã trả: tổng tiền hoàn bằng tổng tiền các đơn đã trả của giải', async () => {
    const { f, runners } = await cancelledEventWithTickets();
    const paidTotal = (await Booking.find({ eventId: f.event._id, status: 'PAID' }).lean()).reduce((sum, b) => sum + b.finalAmount, 0);
    const result = await refundAll(f);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual({ refunded: result.body.refunded, alreadyRefunded: result.body.alreadyRefunded, failed: result.body.failed.length }, { refunded: 4, alreadyRefunded: 0, failed: 0 });
    assert.deepEqual(await refundCredits(f), { count: 4, total: paidTotal });
    for (const { runner } of runners.slice(0, 3)) assert.equal((await walletOf(runner)).balance, 300000);
    const payerWallet = await walletOf(runners[3].runner);
    assert.deepEqual([payerWallet.balance, payerWallet.lockedBalance], [100000, 100000]);
    assert.equal(await Registration.countDocuments({ eventId: f.event._id, status: { $ne: 'CANCELLED' } }), 0);
    assert.equal((await EventCategory.findById(f.category._id)).quotaSold, 0);
  });

  it('chạy lần hai thì mọi đơn được báo đã hoàn từ trước, không cộng thêm', async () => {
    const { f } = await cancelledEventWithTickets();
    await refundAll(f);
    const again = await refundAll(f);
    assert.equal(again.status, 200);
    assert.equal(again.body.refunded, 0);
    assert.equal(again.body.alreadyRefunded, 4);
    assert.equal((await refundCredits(f)).count, 4);
  });

  it('ba lần bấm cùng lúc vẫn chỉ hoàn mỗi vé một lần', async () => {
    const { f, runners } = await cancelledEventWithTickets();
    const results = await Promise.all([refundAll(f), refundAll(f), refundAll(f)]);
    assert.ok(results.every(r => r.status === 200), JSON.stringify(results.map(r => r.body)));
    assert.equal(results.reduce((sum, r) => sum + r.body.refunded, 0), 4);
    assert.equal((await refundCredits(f)).count, 4);
    assert.equal(await Refund.countDocuments({ eventId: f.event._id }), 4);
    for (const { runner } of runners.slice(0, 3)) assert.equal((await walletOf(runner)).balance, 300000);
  });

  it('người đã tự hủy trước đó được tính là đã hoàn, không hoàn thêm', async () => {
    const f = await openEvent(), early = await createUser({ balance: 300000 }), stay = await createUser({ balance: 300000 });
    assert.equal((await cancel(early, await buyWithWallet(early, f))).status, 200);
    await buyWithWallet(stay, f);
    await cancelEvent(f);
    const result = await refundAll(f);
    assert.deepEqual([result.body.refunded, result.body.alreadyRefunded], [1, 1]);
    assert.equal((await walletOf(early)).balance, 300000);
    assert.equal((await walletOf(stay)).balance, 300000);
  });

  it('giải bị hủy thì không trừ tiền hoàn khi điểm thưởng đã tiêu hết', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    await buyWithWallet(runner, f);
    await RunPoints.updateOne({ userId: runner.id }, { $set: { balance: 0 } });
    await cancelEvent(f);
    await refundAll(f);
    assert.equal((await walletOf(runner)).balance, 300000);
  });

  it('vé đã bán lại: hoàn người đang giữ vé đúng giá gốc, người bán không nhận thêm', async () => {
    const f = await openEvent(), seller = await createUser({ balance: 300000 }), buyer = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(seller, f);
    const registration = await Registration.findOne({ 'payment.bookingId': bookingId });
    const listed = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId: registration._id, title: 'Nhượng vé 21K', price: 110000 } });
    assert.equal((await request('/marketplace/' + listed.body.listing._id + '/buy', { method: 'POST', as: buyer, body: { newRunnerProfile: runnerInfo } })).status, 200);
    await cancelEvent(f);
    await refundAll(f);
    assert.equal((await walletOf(buyer)).balance, 300000 - 110000 + 100000);
    assert.equal((await walletOf(seller)).balance, 300000 - 100000 + 110000);
    const refund = await Refund.findOne({ bookingId }).lean();
    assert.equal(String(refund.recipientId), buyer.id);
  });

  it('vé đang rao bán: gỡ tin rao rồi hoàn cho người bán', async () => {
    const f = await openEvent(), seller = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(seller, f);
    const registration = await Registration.findOne({ 'payment.bookingId': bookingId });
    const listed = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId: registration._id, title: 'Nhượng vé 21K', price: 100000 } });
    await cancelEvent(f);
    const result = await refundAll(f);
    assert.equal(result.body.refunded, 1, JSON.stringify(result.body));
    assert.equal((await MarketplaceListing.findById(listed.body.listing._id)).status, 'CANCELLED');
    assert.equal((await walletOf(seller)).balance, 300000);
  });

  it('người không phải chủ giải gọi thì bị từ chối; Super Admin hoàn được qua route quản trị nền tảng', async () => {
    const { f } = await cancelledEventWithTickets();
    const stranger = await createUser(), admin = await createUser({ role: 'SUPER_ADMIN' });
    assert.equal((await refundAll(f, stranger)).status, 403);
    assert.equal((await request('/admin/platform/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner })).status, 403);
    const byAdmin = await request('/admin/platform/events/' + f.event._id + '/refund-all', { method: 'POST', as: admin });
    assert.equal(byAdmin.status, 200, JSON.stringify(byAdmin.body));
    assert.equal(byAdmin.body.refunded, 4);
    assert.equal(String((await Refund.findOne({ eventId: f.event._id })).actorId), admin.id);
  });

  it('bảng tổng hợp cho biết số vé chờ hoàn, đã hoàn và số tiền chủ giải còn nợ', async () => {
    const { f } = await cancelledEventWithTickets();
    const before = await request('/admin/events/' + f.event._id + '/refunds/summary', { as: f.owner });
    assert.equal(before.status, 200, JSON.stringify(before.body));
    assert.deepEqual(before.body.pending, { count: 4, amount: 400000 });
    await refundAll(f);
    const after = await request('/admin/events/' + f.event._id + '/refunds/summary', { as: f.owner });
    assert.deepEqual(after.body.pending, { count: 0, amount: 0 });
    assert.deepEqual(after.body.refunded, { count: 4, amount: 400000, organizerOwes: 100000 });
  });
});

describe('Task 3 · Giải bị ẩn vẫn hoàn được', () => {
  it('chủ giải vẫn hoàn tất cả khi giải đã hủy bị Super Admin ẩn', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    await buyWithWallet(runner, f);
    await request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
    await Event.updateOne({ _id: f.event._id }, { $set: { 'moderation.state': 'HIDDEN' } });
    const result = await request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal((await walletOf(runner)).balance, 300000);
  });
});

describe('Task 4 · Hủy đơn giữ chỗ để chọn lại cự ly ngay', () => {
  const PaymentRequest = require('../src/backend/models/PaymentRequest');
  const holdOnly = (user, f, paymentMethod = 'WALLET') => request('/bookings/hold', { method: 'POST', as: user, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod } });
  const cancelHold = (user, bookingId) => request('/bookings/' + bookingId + '/cancel', { method: 'POST', as: user, body: { expectedStatus: 'HOLD' } });

  it('hủy đơn giữ chỗ thì nhả suất ngay và giữ chỗ lại được, ví không đổi', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const held = await holdOnly(runner, f);
    assert.equal((await EventCategory.findById(f.category._id)).quotaHold, 1);
    const result = await cancelHold(runner, held.body.booking._id);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.booking.status, 'CANCELLED');
    assert.equal((await Booking.findById(held.body.booking._id)).status, 'CANCELLED');
    assert.equal((await EventCategory.findById(f.category._id)).quotaHold, 0);
    assert.equal((await walletOf(runner)).balance, 300000);
    assert.equal((await holdOnly(runner, f)).status, 201);
  });

  it('bấm hủy giữ chỗ nhiều lần cùng lúc chỉ nhả suất một lần', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f);
    const results = await Promise.all([1, 2, 3].map(() => cancelHold(runner, held.body.booking._id)));
    assert.ok(results.every(r => r.status === 200), JSON.stringify(results.map(r => r.body)));
    assert.equal((await EventCategory.findById(f.category._id)).quotaHold, 0);
  });

  it('đã bấm "Tôi đã chuyển khoản" thì không hủy được kiểu này', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f, 'VIETQR');
    assert.equal((await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'VIETQR' } })).status, 202);
    const result = await cancelHold(runner, held.body.booking._id);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.TRANSFER_SUBMITTED);
    assert.equal((await Booking.findById(held.body.booking._id)).status, 'HOLD');
    assert.equal((await EventCategory.findById(f.category._id)).quotaHold, 1);
  });

  it('yêu cầu đối soát SePay tạo sẵn lúc giữ chỗ mà người dùng chưa bấm gửi thì vẫn hủy được, yêu cầu bị đóng', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f, 'VIETQR');
    const booking = await Booking.findById(held.body.booking._id);
    const [payment] = await PaymentRequest.create([{ requestKey: 'BOOKING-' + booking._id, userId: runner.id, bookingId: booking._id, kind: 'BOOKING', amount: booking.finalAmount, status: 'PENDING' }]);
    await PaymentRequest.collection.updateOne({ _id: payment._id }, { $set: { createdAt: booking.createdAt, updatedAt: booking.createdAt } });
    const result = await cancelHold(runner, booking._id);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal((await PaymentRequest.findById(payment._id)).status, 'REJECTED');
  });

  it('người khác không hủy được đơn giữ chỗ của mình', async () => {
    const f = await openEvent(), runner = await createUser(), other = await createUser();
    const held = await holdOnly(runner, f);
    assert.equal((await cancelHold(other, held.body.booking._id)).status, 404);
    assert.equal((await Booking.findById(held.body.booking._id)).status, 'HOLD');
  });

  it('bấm hủy giữ chỗ khi đơn vừa được thanh toán thì báo đơn đã đổi, không hoàn tiền', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    const result = await cancelHold(runner, bookingId);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.BOOKING_CHANGED);
    assert.equal((await Booking.findById(bookingId)).status, 'PAID');
    assert.equal((await walletOf(runner)).balance, 200000);
  });

  it('trả bằng ví và hủy giữ chỗ cùng lúc thì chỉ một việc thành công, tiền và suất khớp nhau', async () => {
    const outcomes = new Set();
    // Lệnh hủy xuất phát trễ dần từng vòng (0, 1, 2 ms lặp lại) để có vòng hai transaction chồng lên nhau thật.
    for (let round = 0; round < 24; round++) {
      const f = await openEvent(), runner = await createUser({ balance: 300000 });
      const held = await holdOnly(runner, f);
      const bookingId = held.body.booking._id;
      await Promise.all([
        request('/bookings/' + bookingId + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'WALLET' } }),
        new Promise(resolve => setTimeout(resolve, round % 3)).then(() => cancelHold(runner, bookingId)),
      ]);
      const booking = await Booking.findById(bookingId), category = await EventCategory.findById(f.category._id);
      const wallet = await walletOf(runner), tickets = await Registration.countDocuments({ 'payment.bookingId': bookingId });
      if (booking.status === 'PAID') assert.deepEqual([wallet.balance, tickets, category.quotaHold, category.quotaSold], [200000, 1, 0, 1]);
      else assert.deepEqual([booking.status, wallet.balance, tickets, category.quotaHold, category.quotaSold], ['CANCELLED', 300000, 0, 0, 0]);
      outcomes.add(booking.status);
    }
    // Phải gặp cả hai kết cục, nếu không thì test chưa thật sự cho hai việc chạy đua nhau.
    assert.deepEqual([...outcomes].sort(), ['CANCELLED', 'PAID']);
  });
});

describe('Task 5 · Tiền thừa từ SePay: chủ giải bấm nút cộng vào ví người chuyển', () => {
  const SepayReceipt = require('../src/backend/models/SepayReceipt');
  const { receiveTransaction } = require('../src/backend/services/sepayService');
  const holdOnly = (user, f, paymentMethod = 'VIETQR') => request('/bookings/hold', { method: 'POST', as: user, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod } });

  // Một khoản chuyển SePay đã xác minh vào tài khoản của giải, nội dung là mã đơn; đi qua đúng đường đối soát thật.
  function bankTransfer(f, booking, { paidAt = new Date(), amount = booking.finalAmount } = {}) {
    seq += 1;
    return receiveTransaction({
      connectionId: 'event-' + f.event._id, kind: 'BOOKING', eventId: f.event._id, providerId: 'sepay-' + seq,
      fingerprint: 'fp-' + seq, bankBin: '970422', accountNumber: '123456789', subAccount: '', referenceCode: 'FT' + seq + Date.now(),
      transferType: 'in', amount, paidAt, transferCode: booking.orderCode, content: booking.orderCode,
    });
  }
  const creditWallet = (f, receiptId, as = f.owner) => request('/admin/events/' + f.event._id + '/payments/sepay/receipts/' + receiptId + '/credit-wallet', { method: 'POST', as });

  // Đơn đã trả bằng ví, rồi khoản chuyển khoản cho cùng đơn vẫn đến: SePay để biên nhận ở REVIEW.
  async function paidTwice() {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const held = await holdOnly(runner, f);
    const booking = await Booking.findById(held.body.booking._id);
    assert.equal((await request('/bookings/' + booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'WALLET' } })).status, 200);
    const receipt = await bankTransfer(f, booking);
    assert.deepEqual([receipt.status, receipt.reason], ['REVIEW', 'BOOKING_ALREADY_PAID_OR_CANCELLED']);
    return { f, runner, booking, receipt };
  }

  it('đơn đã trả bằng ví mà chuyển khoản vẫn đến: chủ giải cộng khoản đó vào phần ví bị khóa của người chuyển', async () => {
    const { f, runner, receipt } = await paidTwice();
    const result = await creditWallet(f, receipt._id);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const wallet = await walletOf(runner);
    assert.deepEqual([wallet.balance, wallet.lockedBalance], [200000 + 100000, 100000]);
    const saved = await SepayReceipt.findById(receipt._id).lean();
    assert.equal(saved.status, 'CREDITED');
    assert.equal(String(saved.creditedTo), runner.id);
    assert.equal(saved.organizerOwes, 100000);
    const credit = await Ledger.findOne({ idempotencyKey: 'sepay-excess:' + receipt._id }).lean();
    assert.equal(credit.amount, 100000);
  });

  it('bấm cộng ví nhiều lần cùng lúc chỉ cộng một lần', async () => {
    const { f, runner, receipt } = await paidTwice();
    const results = await Promise.all([1, 2, 3].map(() => creditWallet(f, receipt._id)));
    assert.ok(results.every(r => r.status === 200), JSON.stringify(results.map(r => r.body)));
    assert.equal(await Ledger.countDocuments({ idempotencyKey: 'sepay-excess:' + receipt._id }), 1);
    assert.equal((await walletOf(runner)).balance, 300000);
  });

  it('chuyển khoản cho đơn đã hủy giữ chỗ cũng cộng được vào ví', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f);
    assert.equal((await request('/bookings/' + held.body.booking._id + '/cancel', { method: 'POST', as: runner, body: { expectedStatus: 'HOLD' } })).status, 200);
    const receipt = await bankTransfer(f, await Booking.findById(held.body.booking._id));
    assert.equal(receipt.reason, 'BOOKING_ALREADY_PAID_OR_CANCELLED');
    assert.equal((await creditWallet(f, receipt._id)).status, 200);
    assert.equal((await walletOf(runner)).lockedBalance, 100000);
  });

  it('chuyển khoản đến muộn khi người chạy đã có vé khác cũng cộng được vào ví', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const late = await holdOnly(runner, f);
    // Đơn cũ đã hết hạn giữ chỗ; khoản chuyển của nó được ngân hàng ghi nhận lúc còn hạn nhưng tới muộn.
    await Booking.collection.updateOne({ _id: new (require('mongoose').Types.ObjectId)(late.body.booking._id) }, { $set: { createdAt: new Date(Date.now() - 20 * 60000), expiresAt: new Date(Date.now() - 10 * 60000) } });
    await buyWithWallet(runner, f);
    const receipt = await bankTransfer(f, await Booking.findById(late.body.booking._id), { paidAt: new Date(Date.now() - 15 * 60000) });
    assert.deepEqual([receipt.status, receipt.reason], ['REVIEW', 'ALREADY_REGISTERED']);
    assert.equal((await creditWallet(f, receipt._id)).status, 200);
    assert.deepEqual([(await walletOf(runner)).balance, (await walletOf(runner)).lockedBalance], [300000, 100000]);
  });

  it('biên nhận lệch số tiền không phải tiền thừa nên không cộng ví bằng nút này', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f);
    const receipt = await bankTransfer(f, await Booking.findById(held.body.booking._id), { amount: 90000 });
    assert.equal(receipt.reason, 'AMOUNT_MISMATCH');
    const result = await creditWallet(f, receipt._id);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.RECEIPT_NOT_EXCESS);
    assert.equal((await walletOf(runner)).balance, 0);
  });

  it('chỉ chủ giải của đúng giải được bấm', async () => {
    const { f, runner, receipt } = await paidTwice();
    const otherEvent = await openEvent(), stranger = await createUser(), admin = await createUser({ role: 'SUPER_ADMIN' });
    assert.equal((await creditWallet(f, receipt._id, stranger)).status, 403);
    assert.equal((await creditWallet(f, receipt._id, admin)).status, 403);
    assert.equal((await request('/admin/events/' + otherEvent.event._id + '/payments/sepay/receipts/' + receipt._id + '/credit-wallet', { method: 'POST', as: otherEvent.owner })).status, 404);
    assert.equal((await walletOf(runner)).balance, 200000);
  });

  it('bảng tổng hợp của giải có số tiền thừa đã cộng ví', async () => {
    const { f, receipt } = await paidTwice();
    await creditWallet(f, receipt._id);
    const summary = await request('/admin/events/' + f.event._id + '/refunds/summary', { as: f.owner });
    assert.deepEqual(summary.body.excess, { count: 1, amount: 100000 });
  });
});

describe('Task 6 · Xem trước số tiền hoàn cho hộp xác nhận, và thông tin hoàn trong Vé của tôi', () => {
  const preview = (user, bookingId) => request('/bookings/' + bookingId + '/cancel-preview', { as: user });

  it('xem trước vé còn hạn: số tiền hoàn, hạn hủy, và không ghi gì vào ví hay đơn', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    const result = await preview(runner, bookingId);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.kind, 'PAID');
    assert.equal(result.body.eligible, true);
    assert.equal(result.body.amount, 100000);
    assert.equal(result.body.lockedAmount, 0);
    assert.equal(new Date(result.body.deadline).getTime(), f.event.dateInfo.raceDate.getTime() - 7 * DAY);
    assert.equal((await walletOf(runner)).balance, 200000);
    assert.equal((await Booking.findById(bookingId)).status, 'PAID');
    assert.equal(await Refund.countDocuments({ bookingId }), 0);
  });

  it('xem trước vé chuyển khoản: báo toàn bộ tiền hoàn sẽ bị khóa', async () => {
    const f = await openEvent(), runner = await createUser();
    const result = await preview(runner, await buyWithTransfer(runner, f));
    assert.deepEqual([result.body.amount, result.body.lockedAmount], [100000, 100000]);
  });

  it('xem trước khi điểm thưởng đã tiêu: báo số tiền bị trừ, khớp với lúc hủy thật', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    await RunPoints.updateOne({ userId: runner.id }, { $set: { balance: 0 } });
    const before = await preview(runner, bookingId);
    assert.deepEqual([before.body.amount, before.body.pointsShortfallDeducted, before.body.pointsRevoked], [98000, 2000, 0]);
    const done = await cancel(runner, bookingId);
    assert.equal(done.body.refund.amount, before.body.amount);
  });

  it('xem trước vé quá hạn: báo không hủy được, kèm mã lỗi và hạn', async () => {
    const f = await openEvent({ raceInDays: 5 }), runner = await createUser({ balance: 300000 });
    const result = await preview(runner, await buyWithWallet(runner, f));
    assert.equal(result.status, 200);
    assert.equal(result.body.eligible, false);
    assert.equal(result.body.code, ERROR_CODES.CANCEL_DEADLINE_PASSED);
    assert.ok(result.body.deadline);
  });

  it('xem trước đơn giữ chỗ: hủy được khi chưa báo chuyển khoản, không hủy được sau khi đã báo', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await request('/bookings/hold', { method: 'POST', as: runner, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod: 'VIETQR' } });
    const open = await preview(runner, held.body.booking._id);
    assert.deepEqual([open.body.kind, open.body.eligible], ['HOLD', true]);
    await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'VIETQR' } });
    const sent = await preview(runner, held.body.booking._id);
    assert.deepEqual([sent.body.eligible, sent.body.code], [false, ERROR_CODES.TRANSFER_SUBMITTED]);
  });

  it('người khác không xem trước được đơn của mình', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 }), other = await createUser();
    assert.equal((await preview(other, await buyWithWallet(runner, f))).status, 404);
  });

  it('Vé của tôi có hạn tự hủy của từng vé và số tiền đã hoàn của vé đã hủy', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    const before = await request('/registrations/me', { as: runner });
    assert.equal(new Date(before.body.registrations[0].cancelDeadline).getTime(), f.event.dateInfo.raceDate.getTime() - 7 * DAY);
    await cancel(runner, bookingId);
    const after = await request('/registrations/me', { as: runner });
    const ticket = after.body.registrations.find(item => String(item.payment.bookingId) === String(bookingId));
    assert.equal(ticket.status, 'CANCELLED');
    assert.deepEqual([ticket.refund.amount, ticket.refund.lockedAmount, ticket.refund.reason], [100000, 0, 'SELF_CANCEL']);
  });
});

describe('Task 8 · Người được hoàn tiền thấy một mục trong chuông thông báo', () => {
  const feed = user => request('/notifications', { as: user });

  it('tự hủy vé thì chuông có mục đã hoàn tiền, dẫn tới ví; người khác không thấy', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 }), other = await createUser();
    const bookingId = await buyWithWallet(runner, f);
    const done = await cancel(runner, bookingId);
    const result = await feed(runner);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const item = result.body.notifications.find(n => n.key === 'refund:' + done.body.refund._id);
    assert.ok(item, JSON.stringify(result.body.notifications.map(n => n.key)));
    assert.match(item.title, /hoàn tiền/i);
    assert.match(item.detail, /100\.000/);
    assert.equal(item.href, '/account/wallet');
    assert.equal(item.read, false);
    assert.ok(!(await feed(other)).body.notifications.some(n => n.key.startsWith('refund:')));
  });

  it('giải bị hủy thì người đang giữ vé thấy mục hoàn tiền ghi rõ phần chỉ dùng mua vé', async () => {
    const f = await openEvent(), payer = await createUser();
    const bookingId = await buyWithTransfer(payer, f);
    await request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
    await request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner });
    const refund = await Refund.findOne({ bookingId }).lean();
    const item = (await feed(payer)).body.notifications.find(n => n.key === 'refund:' + refund._id);
    assert.ok(item);
    assert.match(item.title, /giải đã hủy/i);
    assert.match(item.detail, /chỉ dùng mua vé/);
  });

  it('khoản chuyển khoản thừa được cộng ví cũng có mục trong chuông, và đánh dấu đã đọc được', async () => {
    const SepayReceipt = require('../src/backend/models/SepayReceipt');
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    const booking = await Booking.findById(bookingId);
    const [receipt] = await SepayReceipt.create([{ connectionId: 'c', kind: 'BOOKING', eventId: f.event._id, providerId: 'p-' + bookingId, fingerprint: 'f', bankBin: '970422', accountNumber: '123456789', referenceCode: 'FT-N-' + bookingId, transferType: 'in', amount: 100000, paidAt: new Date(), transferCode: booking.orderCode, status: 'REVIEW', reason: 'BOOKING_ALREADY_PAID_OR_CANCELLED' }]);
    assert.equal((await request('/admin/events/' + f.event._id + '/payments/sepay/receipts/' + receipt._id + '/credit-wallet', { method: 'POST', as: f.owner })).status, 200);
    const key = 'sepay-excess:' + receipt._id;
    const item = (await feed(runner)).body.notifications.find(n => n.key === key);
    assert.ok(item);
    assert.match(item.detail, new RegExp(booking.orderCode));
    assert.equal((await request('/notifications/read', { method: 'POST', as: runner, body: { keys: [key] } })).status, 200);
    assert.equal((await feed(runner)).body.notifications.find(n => n.key === key).read, true);
  });
});

describe('Soát code-review · tiền thừa, giới hạn hủy, vé bán lại, giải lớn', () => {
  const mongoose = require('mongoose');
  const SepayReceipt = require('../src/backend/models/SepayReceipt');
  const PaymentRequest = require('../src/backend/models/PaymentRequest');
  const MarketplaceListing = require('../src/backend/models/MarketplaceListing');
  const { receiveTransaction } = require('../src/backend/services/sepayService');
  const holdOnly = (user, f, paymentMethod = 'VIETQR') => request('/bookings/hold', { method: 'POST', as: user, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod } });
  function bankTransfer(f, booking, { paidAt = new Date(), referenceCode } = {}) {
    seq += 1;
    return receiveTransaction({
      connectionId: 'event-' + f.event._id, kind: 'BOOKING', eventId: f.event._id, providerId: 'sepay-r-' + seq,
      fingerprint: 'fp-r-' + seq, bankBin: '970422', accountNumber: '123456789', subAccount: '', referenceCode: referenceCode || 'FTR' + seq + Date.now(),
      transferType: 'in', amount: booking.finalAmount, paidAt, transferCode: booking.orderCode, content: booking.orderCode,
    });
  }
  const creditWallet = (f, receiptId) => request('/admin/events/' + f.event._id + '/payments/sepay/receipts/' + receiptId + '/credit-wallet', { method: 'POST', as: f.owner });

  it('đơn được chủ giải duyệt tay rồi webhook của cùng khoản chuyển mới tới: không cộng ví lần nữa', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f);
    const sent = await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'VIETQR' } });
    // Chủ giải gõ tay mã giao dịch khác dạng mã SePay sẽ gửi, nên không đối chiếu được bằng mã.
    await request('/admin/events/' + f.event._id + '/payments/' + sent.body.paymentRequest._id + '/review', { method: 'POST', as: f.owner, body: { status: 'APPROVED', bankReference: 'ft-go-tay-123' } });
    const receipt = await bankTransfer(f, await Booking.findById(held.body.booking._id), { referenceCode: 'FT26337000111' });
    assert.equal(receipt.reason, 'BOOKING_ALREADY_PAID_OR_CANCELLED');
    const result = await creditWallet(f, receipt._id);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.RECEIPT_MAYBE_SAME_TRANSFER);
    assert.equal((await walletOf(runner)).balance, 0);
    assert.equal((await SepayReceipt.findById(receipt._id)).status, 'REVIEW');
  });

  it('mã giao dịch của biên nhận đã được dùng để duyệt một yêu cầu thì không cộng ví', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    const other = await createUser();
    const otherHeld = await holdOnly(other, f);
    const sent = await request('/bookings/' + otherHeld.body.booking._id + '/confirm', { method: 'POST', as: other, body: { paymentMethod: 'VIETQR' } });
    await request('/admin/events/' + f.event._id + '/payments/' + sent.body.paymentRequest._id + '/review', { method: 'POST', as: f.owner, body: { status: 'APPROVED', bankReference: 'FTDADUNG01' } });
    const receipt = await bankTransfer(f, await Booking.findById(bookingId), { referenceCode: 'FTDADUNG01' });
    assert.equal(receipt.status, 'REVIEW');
    const result = await creditWallet(f, receipt._id);
    assert.equal(result.status, 409);
    assert.ok(ERROR_CODES.RECEIPT_MAYBE_SAME_TRANSFER);
    assert.equal(result.body.code, ERROR_CODES.RECEIPT_MAYBE_SAME_TRANSFER);
    assert.equal((await walletOf(runner)).balance, 200000);
  });

  it('đơn đã được SePay xác nhận rồi có thêm một khoản chuyển khác: đó là chuyển hai lần thật, cộng ví được', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f);
    const booking = await Booking.findById(held.body.booking._id);
    assert.equal((await bankTransfer(f, booking)).status, 'APPLIED');
    const again = await bankTransfer(f, booking);
    assert.equal(again.reason, 'BOOKING_ALREADY_PAID_OR_CANCELLED');
    assert.equal((await creditWallet(f, again._id)).status, 200);
    assert.equal((await walletOf(runner)).lockedBalance, 100000);
  });

  it('cộng tiền thừa của đơn người đã có vé khác thì đóng luôn yêu cầu đối soát đang chờ của đơn đó', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const late = await holdOnly(runner, f);
    const sent = await request('/bookings/' + late.body.booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'VIETQR' } });
    assert.equal(sent.status, 202);
    await Booking.collection.updateOne({ _id: new mongoose.Types.ObjectId(late.body.booking._id) }, { $set: { createdAt: new Date(Date.now() - 20 * 60000), expiresAt: new Date(Date.now() - 10 * 60000) } });
    await buyWithWallet(runner, f);
    const receipt = await bankTransfer(f, await Booking.findById(late.body.booking._id), { paidAt: new Date(Date.now() - 15 * 60000) });
    assert.equal(receipt.reason, 'ALREADY_REGISTERED');
    assert.equal((await creditWallet(f, receipt._id)).status, 200);
    assert.equal((await PaymentRequest.findById(sent.body.paymentRequest._id)).status, 'REJECTED');
    const approve = await request('/admin/events/' + f.event._id + '/payments/' + sent.body.paymentRequest._id + '/review', { method: 'POST', as: f.owner, body: { status: 'APPROVED', bankReference: 'FTSAU01' } });
    assert.equal(approve.status, 409);
  });

  async function limitRace(price) {
    const runner = await createUser({ balance: 1000000 });
    const first = await openEvent({ price });
    assert.equal((await cancel(runner, await buyWithWallet(runner, first))).status, 200);
    const a = await openEvent({ price }), b = await openEvent({ price });
    const [bookingA, bookingB] = [await buyWithWallet(runner, a), await buyWithWallet(runner, b)];
    const results = await Promise.all([cancel(runner, bookingA), cancel(runner, bookingB)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409], JSON.stringify(results.map(r => r.body)));
    assert.equal(await Refund.countDocuments({ recipientId: runner.id, reason: 'SELF_CANCEL' }), 2);
  }
  it('hai lệnh tự hủy ở hai giải gửi cùng lúc không vượt giới hạn 2 lần (vé có tiền)', () => limitRace(100000));
  it('hai lệnh tự hủy ở hai giải gửi cùng lúc không vượt giới hạn 2 lần (vé 0đ)', () => limitRace(0));

  it('vé mua bằng tiền khóa đem bán lại: người bán nhận phần đó vẫn bị khóa; giải hủy thì người mua lại được hoàn tiền thường', async () => {
    const f = await openEvent(), seller = await createUser(), buyer = await createUser({ balance: 300000 });
    // Người bán có 100.000đ bị khóa từ vé chuyển khoản đã hủy, rồi dùng nó mua vé giải này.
    const old = await openEvent();
    assert.equal((await cancel(seller, await buyWithTransfer(seller, old))).status, 200);
    const bookingId = await buyWithWallet(seller, f);
    assert.equal((await Booking.findById(bookingId)).walletLockedUsed, 100000);
    const registration = await Registration.findOne({ 'payment.bookingId': bookingId });
    const listed = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId: registration._id, title: 'Nhượng vé', price: 110000 } });
    assert.equal((await request('/marketplace/' + listed.body.listing._id + '/buy', { method: 'POST', as: buyer, body: { newRunnerProfile: runnerInfo } })).status, 200);
    const sellerWallet = await walletOf(seller);
    assert.deepEqual([sellerWallet.balance, sellerWallet.lockedBalance], [110000, 100000]);
    await request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
    await request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner });
    const buyerWallet = await walletOf(buyer);
    assert.deepEqual([buyerWallet.balance, buyerWallet.lockedBalance], [300000 - 110000 + 100000, 0]);
    assert.equal((await Refund.findOne({ bookingId }).lean()).lockedAmount, 0);
    assert.ok(await MarketplaceListing.exists({ _id: listed.body.listing._id, status: 'SOLD' }));
  });

  it('đơn đã trả rồi tự hủy được đánh dấu refunded trong danh sách đơn của tôi', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    await cancel(runner, bookingId);
    const mine = await request('/bookings/me', { as: runner });
    assert.equal(mine.body.bookings.find(b => b._id === bookingId).refunded, true);
  });

  it('bảng tổng hợp đếm khoản chuyển khoản đã báo mà chưa đối soát, để giải hủy không bị báo là đã hoàn hết', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f);
    await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'VIETQR' } });
    await request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
    const summary = await request('/admin/events/' + f.event._id + '/refunds/summary', { as: f.owner });
    assert.deepEqual(summary.body.pendingTransfers, { count: 1, amount: 100000 });
  });

  it('giải lớn: mỗi lần bấm hoàn tối đa theo giới hạn lô và báo số vé còn lại', async () => {
    const previous = process.env.REFUND_CALL_LIMIT;
    process.env.REFUND_CALL_LIMIT = '2';
    try {
      const f = await openEvent();
      for (let i = 0; i < 3; i++) await buyWithWallet(await createUser({ balance: 300000 }), f);
      await request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
      const first = await request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner });
      assert.deepEqual([first.body.refunded, first.body.remaining], [2, 1]);
      const second = await request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner });
      assert.deepEqual([second.body.refunded, second.body.remaining], [1, 0]);
    } finally {
      if (previous === undefined) delete process.env.REFUND_CALL_LIMIT; else process.env.REFUND_CALL_LIMIT = previous;
    }
  });
});

describe('Soát chuyên gia · tiền khóa, tiền thừa, luồng chủ giải, chuông thông báo', () => {
  const mongoose = require('mongoose');
  const SepayReceipt = require('../src/backend/models/SepayReceipt');
  const PaymentRequest = require('../src/backend/models/PaymentRequest');
  const { receiveTransaction } = require('../src/backend/services/sepayService');
  const holdOnly = (user, f, paymentMethod = 'VIETQR') => request('/bookings/hold', { method: 'POST', as: user, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod } });
  function bankTransfer(f, booking, { paidAt = new Date(), referenceCode, providerId } = {}) {
    seq += 1;
    return receiveTransaction({
      connectionId: 'event-' + f.event._id, kind: 'BOOKING', eventId: f.event._id, providerId: providerId || 'sepay-x-' + seq,
      fingerprint: 'fp-x-' + seq, bankBin: '970422', accountNumber: '123456789', subAccount: '', referenceCode: referenceCode || 'FTX' + seq + Date.now(),
      transferType: 'in', amount: booking.finalAmount, paidAt, transferCode: booking.orderCode, content: booking.orderCode,
    });
  }
  const creditWallet = (f, receiptId) => request('/admin/events/' + f.event._id + '/payments/sepay/receipts/' + receiptId + '/credit-wallet', { method: 'POST', as: f.owner });
  const cancelEvent = f => request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
  const refundAll = f => request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner });
  const BANK = { name: 'Vietcombank', accountNumber: '0123456789', accountName: 'NGUYEN VAN B' };

  it('vé mua bằng tiền khóa bán rẻ cho người quen rồi giải hủy: tổng tiền khóa vẫn giữ nguyên, người mua chỉ rút được số họ đã trả', async () => {
    const f = await openEvent(), seller = await createUser(), buyer = await createUser({ balance: 300000 });
    assert.equal((await cancel(seller, await buyWithTransfer(seller, await openEvent()))).status, 200);
    const bookingId = await buyWithWallet(seller, f);
    const registration = await Registration.findOne({ 'payment.bookingId': bookingId });
    const listed = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId: registration._id, title: 'Nhượng rẻ', price: 1000 } });
    assert.equal((await request('/marketplace/' + listed.body.listing._id + '/buy', { method: 'POST', as: buyer, body: { newRunnerProfile: runnerInfo } })).status, 200);
    await cancelEvent(f);
    await refundAll(f);
    const [s, b] = [await walletOf(seller), await walletOf(buyer)];
    assert.equal(s.lockedBalance + b.lockedBalance, 100000, `khóa người bán ${s.lockedBalance}, người mua ${b.lockedBalance}`);
    assert.deepEqual([b.balance, b.lockedBalance], [300000 - 1000 + 100000, 99000]);
    // Tiền thường của người mua: 300.000đ sẵn có − 1.000đ trả người bán + 1.000đ hoàn = 300.000đ; phần 99.000đ khóa không rút được.
    assert.equal((await request('/withdrawals', { method: 'POST', as: buyer, body: { amount: 301000, bank: BANK } })).status, 400);
    assert.equal((await request('/withdrawals', { method: 'POST', as: buyer, body: { amount: 300000, bank: BANK } })).status, 201);
  });

  it('SePay gửi trùng một giao dịch (cùng mã, khác id): chỉ cộng tiền thừa một lần, kể cả bấm cùng lúc', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const booking = await Booking.findById(await buyWithWallet(runner, f));
    const first = await bankTransfer(f, booking, { referenceCode: 'FTSAME01' });
    const second = await bankTransfer(f, booking, { referenceCode: 'FTSAME01' });
    assert.deepEqual([first.status, second.status], ['REVIEW', 'REVIEW']);
    const results = await Promise.all([creditWallet(f, first._id), creditWallet(f, second._id)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409], JSON.stringify(results.map(r => r.body)));
    assert.equal(results.find(r => r.status === 409).body.code, ERROR_CODES.RECEIPT_MAYBE_SAME_TRANSFER);
    assert.equal((await walletOf(runner)).balance, 300000);
  });

  it('chuyển khoản trùng tới sau hạn giữ chỗ của đơn đã trả bằng ví vẫn cộng được vào ví', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const booking = await Booking.findById(await buyWithWallet(runner, f));
    const receipt = await bankTransfer(f, booking, { paidAt: new Date(booking.expiresAt.getTime() + 60000) });
    assert.equal(receipt.reason, 'PAYMENT_AFTER_EXPIRY');
    assert.equal((await creditWallet(f, receipt._id)).status, 200);
    assert.deepEqual([(await walletOf(runner)).balance, (await walletOf(runner)).lockedBalance], [300000, 100000]);
  });

  it('giải hủy khi tiền chuyển khoản đang trên đường: chủ giải cộng được vào ví, yêu cầu chờ được đóng, người chạy hủy được giữ chỗ', async () => {
    const f = await openEvent(), runner = await createUser();
    const held = await holdOnly(runner, f);
    const sent = await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: runner, body: { paymentMethod: 'VIETQR' } });
    await cancelEvent(f);
    const receipt = await bankTransfer(f, await Booking.findById(held.body.booking._id));
    assert.equal(receipt.reason, 'EVENT_NOT_PAYABLE');
    assert.equal((await creditWallet(f, receipt._id)).status, 200);
    assert.equal((await walletOf(runner)).lockedBalance, 100000);
    assert.equal((await PaymentRequest.findById(sent.body.paymentRequest._id)).status, 'REJECTED');
    const summary = await request('/admin/events/' + f.event._id + '/refunds/summary', { as: f.owner });
    assert.deepEqual(summary.body.pendingTransfers, { count: 0, amount: 0 });
    assert.equal((await request('/bookings/' + held.body.booking._id + '/cancel', { method: 'POST', as: runner, body: { expectedStatus: 'HOLD' } })).status, 200);
  });

  it('đơn chuyển khoản bị trừ tiền vì thiếu điểm: chủ giải vẫn nợ đủ số đã nhận', async () => {
    const f = await openEvent(), runner = await createUser();
    const bookingId = await buyWithTransfer(runner, f);
    await RunPoints.updateOne({ userId: runner.id }, { $set: { balance: 0 } });
    const done = await cancel(runner, bookingId);
    assert.equal(done.body.refund.amount, 98000);
    assert.equal(done.body.refund.organizerOwes, 100000);
  });

  it('tự hủy với điểm thưởng thiếu thì điểm tích lũy trọn đời trừ đủ số điểm của vé', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    await RunPoints.updateOne({ userId: runner.id }, { $set: { balance: 0 } });
    await cancel(runner, bookingId);
    assert.equal((await RunPoints.findOne({ userId: runner.id })).lifetimeEarned, 0);
  });

  it('giải đã kết thúc thì không tự hủy được, kể cả khi ngày chạy bị dời ra sau', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    await Event.updateOne({ _id: f.event._id }, { $set: { status: 'COMPLETED', 'dateInfo.raceDate': new Date(Date.now() + 60 * DAY) } });
    const result = await cancel(runner, bookingId);
    assert.equal(result.status, 409);
    assert.equal(result.body.code, ERROR_CODES.CANCEL_DEADLINE_PASSED);
  });

  it('người bán không thấy cờ đã hoàn của khoản hoàn cho người mua lại', async () => {
    const f = await openEvent(), seller = await createUser({ balance: 300000 }), buyer = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(seller, f);
    const registration = await Registration.findOne({ 'payment.bookingId': bookingId });
    const listed = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId: registration._id, title: 'Nhượng', price: 100000 } });
    await request('/marketplace/' + listed.body.listing._id + '/buy', { method: 'POST', as: buyer, body: { newRunnerProfile: runnerInfo } });
    await cancelEvent(f);
    await refundAll(f);
    const mine = await request('/bookings/me', { as: seller });
    assert.notEqual(mine.body.bookings.find(b => b._id === bookingId).refunded, true);
  });

  it('giải bị ẩn: đường dẫn khác kết thúc bằng /refund-all vẫn bị middleware chặn', async () => {
    const f = await openEvent();
    await Event.updateOne({ _id: f.event._id }, { $set: { 'moderation.state': 'HIDDEN' } });
    const result = await request('/admin/events/' + f.event._id + '/categories/refund-all', { method: 'PATCH', as: f.owner, body: { name: 'x' } });
    assert.equal(result.status, 409);
    assert.match(result.body.message, /kiểm duyệt/);
  });

  it('chuông không báo "bị từ chối" khi chính người dùng hủy giữ chỗ, và không còn mục vé cho vé đã hủy', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const held = await holdOnly(runner, f);
    const booking = await Booking.findById(held.body.booking._id);
    const [payment] = await PaymentRequest.create([{ requestKey: 'BOOKING-' + booking._id, userId: runner.id, bookingId: booking._id, kind: 'BOOKING', amount: booking.finalAmount, status: 'PENDING' }]);
    await PaymentRequest.collection.updateOne({ _id: payment._id }, { $set: { createdAt: booking.createdAt, updatedAt: booking.createdAt } });
    await request('/bookings/' + booking._id + '/cancel', { method: 'POST', as: runner, body: { expectedStatus: 'HOLD' } });
    const paidId = await buyWithWallet(runner, f);
    await cancel(runner, paidId);
    const feed = (await request('/notifications', { as: runner })).body.notifications;
    const closed = feed.find(n => n.key.startsWith('payment:' + payment._id));
    assert.ok(closed);
    assert.doesNotMatch(closed.title, /từ chối/);
    const ticket = await Registration.findOne({ 'payment.bookingId': paidId });
    assert.ok(!feed.some(n => n.key === 'ticket:' + ticket._id), JSON.stringify(feed.map(n => n.key)));
  });

  it('lọc biên nhận đã cộng ví theo trạng thái CREDITED', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const booking = await Booking.findById(await buyWithWallet(runner, f));
    const receipt = await bankTransfer(f, booking);
    await creditWallet(f, receipt._id);
    const list = await request('/admin/events/' + f.event._id + '/payments/sepay/receipts?status=CREDITED', { as: f.owner });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.receipts.map(r => r._id), [String(receipt._id)]);
  });

  it('vé đã check-in của giải đã hủy: xem trước báo rõ chủ giải sẽ hoàn', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const bookingId = await buyWithWallet(runner, f);
    await Registration.updateOne({ 'payment.bookingId': bookingId }, { $set: { status: 'CHECKED_IN', 'logistics.hasCheckedIn': true } });
    await cancelEvent(f);
    const preview = await request('/bookings/' + bookingId + '/cancel-preview', { as: runner });
    assert.equal(preview.body.eligible, false);
    assert.match(preview.body.message, /chủ giải/i);
  });

  it('bấm hoàn tất cả song song: mỗi lượt báo đúng số vé tự hoàn và số vé đã được hoàn trước hoặc bởi lượt khác', async () => {
    const f = await openEvent();
    for (let i = 0; i < 4; i++) await buyWithWallet(await createUser({ balance: 300000 }), f);
    await cancelEvent(f);
    const results = await Promise.all([refundAll(f), refundAll(f), refundAll(f)]);
    assert.equal(results.reduce((sum, r) => sum + r.body.refunded, 0), 4);
    for (const r of results) assert.equal(r.body.refunded + r.body.alreadyRefunded, 4, JSON.stringify(r.body));
  });
});

describe('Soát chuyên gia vòng 2 · phần khóa đi theo vé, biên nhận trùng, đơn lỗi', () => {
  const { receiveTransaction } = require('../src/backend/services/sepayService');
  const SepayReceipt = require('../src/backend/models/SepayReceipt');
  const BANK = { name: 'Vietcombank', accountNumber: '0123456789', accountName: 'NGUYEN VAN C' };
  const resell = async (seller, buyer, registrationId, price) => {
    const listed = await request('/marketplace', { method: 'POST', as: seller, body: { listingType: 'BIB_TRANSFER', registrationId, title: 'Nhượng', price } });
    assert.equal(listed.status, 201, JSON.stringify(listed.body));
    const bought = await request('/marketplace/' + listed.body.listing._id + '/buy', { method: 'POST', as: buyer, body: { newRunnerProfile: runnerInfo } });
    assert.equal(bought.status, 200, JSON.stringify(bought.body));
  };

  it('bán lại ba tầng (rẻ rồi đủ giá) rồi giải hủy: tổng tiền khóa cả chuỗi vẫn bằng số tiền khóa ban đầu', async () => {
    const f = await openEvent(), a = await createUser(), b = await createUser({ balance: 100000 }), c = await createUser({ balance: 200000 });
    assert.equal((await cancel(a, await buyWithTransfer(a, await openEvent()))).status, 200);
    const bookingId = await buyWithWallet(a, f);
    const registration = await Registration.findOne({ 'payment.bookingId': bookingId });
    await resell(a, b, registration._id, 1000);
    await resell(b, c, registration._id, 100000);
    await request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
    await request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner });
    const [wa, wb, wc] = [await walletOf(a), await walletOf(b), await walletOf(c)];
    assert.equal(wa.lockedBalance + wb.lockedBalance + wc.lockedBalance, 100000, `khóa ${wa.lockedBalance}/${wb.lockedBalance}/${wc.lockedBalance}`);
    assert.deepEqual([wb.balance, wb.lockedBalance], [100000 - 1000 + 100000, 99000]);
    assert.deepEqual([wc.balance, wc.lockedBalance], [200000, 0]);
    // Tiền thường của B: 99.000đ còn lại + 1.000đ tiền thường từ lần bán = 100.000đ; 99.000đ khóa không rút được.
    assert.equal((await request('/withdrawals', { method: 'POST', as: b, body: { amount: 101000, bank: BANK } })).status, 400);
    assert.equal((await request('/withdrawals', { method: 'POST', as: b, body: { amount: 100000, bank: BANK } })).status, 201);
  });

  it('biên nhận đã được cộng ví thì SePay gửi trùng giao dịch đó không cấp được vé', async () => {
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const late = await request('/bookings/hold', { method: 'POST', as: runner, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod: 'WALLET' } });
    await Booking.collection.updateOne({ _id: new (require('mongoose').Types.ObjectId)(late.body.booking._id) }, { $set: { createdAt: new Date(Date.now() - 20 * 60000), expiresAt: new Date(Date.now() - 10 * 60000) } });
    const paidId = await buyWithWallet(runner, f);
    const lateBooking = await Booking.findById(late.body.booking._id);
    const transfer = providerId => receiveTransaction({ connectionId: 'event-' + f.event._id, kind: 'BOOKING', eventId: f.event._id, providerId, fingerprint: 'fp-' + providerId,
      bankBin: '970422', accountNumber: '123456789', subAccount: '', referenceCode: 'FTDUP999', transferType: 'in', amount: lateBooking.finalAmount,
      paidAt: new Date(Date.now() - 15 * 60000), transferCode: lateBooking.orderCode, content: lateBooking.orderCode });
    const first = await transfer('dup-a-' + Date.now());
    assert.equal(first.reason, 'ALREADY_REGISTERED');
    assert.equal((await request('/admin/events/' + f.event._id + '/payments/sepay/receipts/' + first._id + '/credit-wallet', { method: 'POST', as: f.owner })).status, 200);
    assert.equal((await cancel(runner, paidId)).status, 200);
    const again = await transfer('dup-b-' + Date.now());
    assert.notEqual(again.status, 'APPLIED', JSON.stringify(again));
    assert.equal(await Registration.countDocuments({ 'payment.bookingId': lateBooking._id }), 0);
    assert.equal((await SepayReceipt.findById(again._id)).reason, 'BANK_REFERENCE_USED');
  });

  it('đơn lỗi không chiếm hết lượt hoàn của mỗi lần bấm: đơn hợp lệ phía sau vẫn được hoàn', async () => {
    const previous = process.env.REFUND_CALL_LIMIT;
    process.env.REFUND_CALL_LIMIT = '2';
    try {
      const f = await openEvent();
      const ids = [];
      for (let i = 0; i < 3; i++) ids.push(await buyWithWallet(await createUser({ balance: 300000 }), f));
      // Hai đơn đầu có vé bị đổi tay sang CANCELLED (dữ liệu hỏng): hoàn tự động báo lỗi cần đối soát.
      await Registration.updateMany({ 'payment.bookingId': { $in: ids.slice(0, 2) } }, { $set: { status: 'CANCELLED' } });
      await request('/admin/events/' + f.event._id, { method: 'PATCH', as: f.owner, body: { status: 'CANCELLED' } });
      const result = await request('/admin/events/' + f.event._id + '/refund-all', { method: 'POST', as: f.owner });
      assert.deepEqual([result.body.refunded, result.body.failed.length, result.body.remaining], [1, 2, 0], JSON.stringify(result.body));
    } finally {
      if (previous === undefined) delete process.env.REFUND_CALL_LIMIT; else process.env.REFUND_CALL_LIMIT = previous;
    }
  });
});

describe('Soát chuyên gia vòng 3 · duyệt tay không dùng lại khoản đã cộng ví', () => {
  it('chủ giải duyệt tay bằng mã giao dịch đã được cộng vào ví như tiền thừa thì bị từ chối, không cấp vé', async () => {
    const { receiveTransaction } = require('../src/backend/services/sepayService');
    const f = await openEvent(), runner = await createUser({ balance: 300000 });
    const paid = await Booking.findById(await buyWithWallet(runner, f));
    const receipt = await receiveTransaction({ connectionId: 'event-' + f.event._id, kind: 'BOOKING', eventId: f.event._id, providerId: 'r3-' + Date.now(), fingerprint: 'r3',
      bankBin: '970422', accountNumber: '123456789', subAccount: '', referenceCode: 'FTR3REUSE', transferType: 'in', amount: paid.finalAmount, paidAt: new Date(),
      transferCode: paid.orderCode, content: paid.orderCode });
    assert.equal((await request('/admin/events/' + f.event._id + '/payments/sepay/receipts/' + receipt._id + '/credit-wallet', { method: 'POST', as: f.owner })).status, 200);
    const other = await createUser();
    const held = await request('/bookings/hold', { method: 'POST', as: other, body: { eventId: f.event._id, categoryId: f.category._id, runnerInfo, paymentMethod: 'VIETQR' } });
    const sent = await request('/bookings/' + held.body.booking._id + '/confirm', { method: 'POST', as: other, body: { paymentMethod: 'VIETQR' } });
    const approve = await request('/admin/events/' + f.event._id + '/payments/' + sent.body.paymentRequest._id + '/review', { method: 'POST', as: f.owner, body: { status: 'APPROVED', bankReference: 'FTR3REUSE' } });
    assert.equal(approve.status, 409, JSON.stringify(approve.body));
    assert.equal(approve.body.code, ERROR_CODES.BANK_REFERENCE_USED);
    assert.equal(await Registration.countDocuments({ 'payment.bookingId': held.body.booking._id }), 0);
  });
});
