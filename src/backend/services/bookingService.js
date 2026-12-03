const { lockOperationalEvent } = require('./eventPolicy');
const crypto = require('crypto');
const Booking = require('../models/Booking');
const EventCategory = require('../models/EventCategory');
const Registration = require('../models/Registration');
const RunPoints = require('../models/RunPoints');
const PaymentRequest = require('../models/PaymentRequest');
const { processPayment } = require('./walletService');
const mongoose = require('mongoose');
const transaction = require('./transaction');
const BibCounter = require('../models/BibCounter');
const { PAYABLE_EVENT_STATUSES } = require('../../lib/eventStatus.cjs');
const { assert, escapeRegex } = require('../lib/errors');

// Vé còn hiệu lực của một người trong giải: luật "một tài khoản một vé mỗi giải" (P23) dựa vào danh sách này.
const ACTIVE_TICKET_STATUSES = Object.freeze(['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED', 'PENDING_TRANSFER']);

const CONNECTION_ERRORS = ['MongoNetworkError', 'MongoNetworkTimeoutError', 'MongoServerSelectionError', 'MongoNotConnectedError'];
function isConnectionError(error) {
  return CONNECTION_ERRORS.includes(error?.name) || Boolean(error?.hasErrorLabel?.('TransientTransactionError'));
}

async function expireBookings({ userId, eventId, bookingId } = {}) {
  // Request handlers release only relevant holds; the background job still sweeps globally.
  const scope = { ...(userId ? { userId } : {}), ...(eventId ? { eventId } : {}), ...(bookingId ? { _id: bookingId } : {}) };
  const expired = await Booking.find({ ...scope, status: 'HOLD', expiresAt: { $lte: new Date() } }).sort({ expiresAt: 1 }).select('_id').limit(500).lean();
  const report = { expired: 0, inconsistent: 0, failed: 0 };
  for (const item of expired) {
    let outcome;
    try {
      outcome = await transaction(async (session) => {
        // lean: đơn có categoryId sai kiểu (nhập tay hỏng) vẫn đọc được, không ném lỗi ép kiểu khi dựng document.
        const booking = await Booking.findOneAndUpdate({ _id: item._id, status: 'HOLD', expiresAt: { $lte: new Date() } }, { $set: { status: 'EXPIRED' } }, { session, new: true, lean: true });
        if (!booking) return null;
        if (!mongoose.isObjectIdOrHexString(booking.categoryId)) return 'invalid-category';
        const category = await EventCategory.findOneAndUpdate({ _id: booking.categoryId, quotaHold: { $gte: 1 } }, { $inc: { quotaHold: -1 } }, { session });
        return category ? 'released' : 'quota-already-zero';
      });
    } catch (error) {
      // Mất kết nối DB thì ném ra để request báo lỗi ngay. Lỗi dữ liệu của một đơn chỉ được ghi lại, để một đơn hỏng
      // không chặn việc nhả chỗ các đơn khác (soát chuyên gia P23 vòng 2).
      if (isConnectionError(error)) throw error;
      report.failed += 1;
      console.error(`Không nhả được chỗ của đơn ${item._id}, cần đối soát tay: ${error.name}`);
      continue;
    }
    if (outcome === 'released') report.expired += 1;
    if (outcome === 'invalid-category' || outcome === 'quota-already-zero') {
      // Đơn vẫn được đóng (không trừ quotaHold xuống âm) để job không thử lại mãi và không chặn đơn lành.
      report.inconsistent += 1;
      console.warn(outcome === 'invalid-category'
        ? `Đơn ${item._id} hết hạn nhưng categoryId sai kiểu; đã đóng đơn, cần trả suất tay cho đúng cự ly.`
        : `Đơn ${item._id} hết hạn nhưng quotaHold của cự ly đã về 0; đã đóng đơn, cần đối soát số suất.`);
    }
  }
  return report;
}
// Số BIB ngắn, theo thứ tự trong mỗi tiền tố mã cự ly: 21K-0001, 21K-0002... Vé cấp trước P23 giữ BIB cũ.
// Số kế tiếp đã bị dùng (ban tổ chức gán tay) thì nhảy qua số lớn nhất đang dùng của tiền tố đó, chỉ một lần,
// thay vì thử mò từng số (soát chuyên gia: thử 10 lần rồi hủy thì bộ đếm không bao giờ tiến lên được).
async function nextBibNumber(category, session) {
  const prefix = category.code.slice(0, 12);
  const key = { eventId: category.eventId, prefix };
  const format = seq => prefix + '-' + String(seq).padStart(4, '0');
  const taken = bibNumber => Registration.exists({ eventId: category.eventId, bibNumber }).session(session);
  let counter = await BibCounter.findOneAndUpdate(key, { $inc: { seq: 1 } }, { session, new: true, upsert: true });
  if (!await taken(format(counter.seq))) return format(counter.seq);
  // BIB cũ dạng 16 ký tự hex có thể toàn chữ số, nên chỉ tính số 4–15 chữ số của định dạng mới.
  const used = await Registration.find({ eventId: category.eventId, bibNumber: { $regex: '^' + escapeRegex(prefix) + '-\\d{4,15}$' } })
    .select('bibNumber').session(session).lean();
  const highest = Math.max(counter.seq, ...used.map(row => Number(row.bibNumber.slice(prefix.length + 1))));
  counter = await BibCounter.findOneAndUpdate(key, { $max: { seq: highest + 1 } }, { session, new: true });
  assert(!await taken(format(counter.seq)), 409, 'Chưa cấp được số BIB. Vui lòng thử thanh toán lại.', 'BIB_UNAVAILABLE');
  return format(counter.seq);
}
async function completeBooking(bookingId, userId, method, session, bankReference, verifiedPaidAt) {
  const booking = await Booking.findOne({ _id: bookingId, userId }).session(session);
  assert(booking, 404, 'Booking not found.');
  if (booking.status === 'PAID') {
    const registration = await Registration.findOne({ 'payment.bookingId': booking._id }).session(session);
    assert(registration, 409, 'Paid booking needs reconciliation.');
    // Vé đã bán lại qua marketplace thì thuộc người mua (giữ nguyên payment.bookingId của đơn gốc). Người bán gọi lại
    // xác nhận đơn gốc chỉ biết đơn đã xong, không nhận vé kèm mã QR, email, số điện thoại của người mua.
    if (String(registration.userId) !== String(userId)) return { booking, registration: null, bibNumber: null, transferred: true, pointsAwarded: 0 };
    return { booking, registration, bibNumber: registration.bibNumber, pointsAwarded: 0 };
  }
  const delayedTransfer = method === 'VIETQR' && bankReference && verifiedPaidAt instanceof Date &&
    verifiedPaidAt <= booking.expiresAt && verifiedPaidAt.getTime() >= Math.floor(booking.createdAt.getTime() / 1000) * 1000;
  assert((booking.status === 'HOLD' && (booking.expiresAt > new Date() || delayedTransfer)) ||
    (booking.status === 'EXPIRED' && delayedTransfer), 409, 'Booking is no longer available.');
  assert(method === 'WALLET' || (method === 'VIETQR' && bankReference), 400, 'Verified payment is required.');
  const event = await lockOperationalEvent(booking.eventId, session);
  assert(PAYABLE_EVENT_STATUSES.includes(event.status), 409, 'Giải không còn nhận thanh toán (chưa mở bán, đã hủy hoặc đã kết thúc).', 'EVENT_NOT_PAYABLE');
  // Một tài khoản một vé mỗi giải, kiểm cả lúc cấp vé: chuyển khoản của đơn cũ đến muộn sau khi người dùng đã trả
  // đơn khác thì không cấp vé thứ hai; biên nhận SePay vào hàng đối soát để chủ giải hoàn tiền.
  const ticket = await Registration.exists({ userId, eventId: booking.eventId, status: { $in: ACTIVE_TICKET_STATUSES } }).session(session);
  assert(!ticket, 409, 'Bạn đã có vé giải này. Xem vé trong mục Vé của tôi.', 'ALREADY_REGISTERED');
  if (booking.status === 'EXPIRED') {
    // The expiry job already released this hold. Reacquire only an unsold slot, atomically.
    const available = await EventCategory.findOneAndUpdate({ _id: booking.categoryId, eventId: booking.eventId,
      $expr: { $lt: [{ $add: ['$quotaSold', '$quotaHold'] }, '$quotaTotal'] },
    }, { $inc: { quotaHold: 1 } }, { session });
    assert(available, 409, 'Không còn chỗ cho giao dịch đến chậm.', 'NO_CAPACITY_FOR_DELAYED_PAYMENT');
  }
  let transactionId = bankReference || booking.orderCode;
  if (method === 'WALLET' && booking.finalAmount > 0) {
    const result = await processPayment(userId, booking.finalAmount, 'REGISTRATION', booking._id, 'BOOKING-' + booking._id, session);
    transactionId = String(result.ledger._id);
    booking.walletLockedUsed = result.ledger.lockedAmount || 0;
  }
  const points = booking.pointsDiscount / 1000;
  if (points > 0) {
    assert(Number.isInteger(points), 409, 'Invalid points discount.');
    const updated = await RunPoints.findOneAndUpdate({ userId, balance: { $gte: points } }, {
      $inc: { balance: -points }, $push: { history: { type: 'REDEEMED', amount: points, reason: 'Booking ' + booking.orderCode, referenceType: 'BOOKING', referenceId: booking._id } },
    }, { session });
    assert(updated, 409, 'Insufficient RunPoints. Create a new booking.');
  }
  const pointsAwarded = Math.floor(booking.finalAmount / 50000);
  await RunPoints.findOneAndUpdate({ userId }, {
    $inc: { balance: pointsAwarded, lifetimeEarned: pointsAwarded },
    $push: { history: { type: 'EARNED', amount: pointsAwarded, reason: 'Booking ' + booking.orderCode, referenceType: 'BOOKING', referenceId: booking._id } },
  }, { session, upsert: true });
  const category = await EventCategory.findOneAndUpdate({ _id: booking.categoryId, eventId: booking.eventId, quotaHold: { $gte: 1 } }, { $inc: { quotaHold: -1, quotaSold: 1 } }, { session, new: true });
  assert(category, 409, 'Inconsistent category quota.');
  const bibNumber = await nextBibNumber(category, session);
  const [registration] = await Registration.create([{
    userId, eventId: booking.eventId, categoryId: booking.categoryId, bibNumber,
    qrToken: 'RF-' + crypto.randomBytes(24).toString('hex'), status: 'CONFIRMED',
    runnerProfile: booking.runnerInfo.toObject(),
    payment: { bookingId: booking._id, transactionId, paymentMethod: method, paidAmount: booking.finalAmount, lockedValue: booking.walletLockedUsed || 0 },
    logistics: { shirtSize: booking.runnerInfo.shirtSize },
  }], { session });
  booking.status = 'PAID';
  booking.paymentMethod = method;
  await booking.save({ session });
  if (method === 'WALLET') {
    await PaymentRequest.updateOne({ bookingId: booking._id, kind: 'BOOKING', status: 'PENDING' }, {
      $set: { status: 'REJECTED', reviewedAt: new Date(), reviewNote: 'Đơn đã thanh toán bằng ví; yêu cầu chuyển khoản không còn hiệu lực.' },
    }, { session });
  }
  return { booking, registration, bibNumber, pointsAwarded };
}
module.exports = { expireBookings, completeBooking, isConnectionError, ACTIVE_TICKET_STATUSES };

