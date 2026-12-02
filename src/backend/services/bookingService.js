const { lockOperationalEvent } = require('./eventPolicy');
const crypto = require('crypto');
const Booking = require('../models/Booking');
const EventCategory = require('../models/EventCategory');
const Registration = require('../models/Registration');
const RunPoints = require('../models/RunPoints');
const PaymentRequest = require('../models/PaymentRequest');
const { processPayment } = require('./walletService');
const transaction = require('./transaction');
const BibCounter = require('../models/BibCounter');
const { PAYABLE_EVENT_STATUSES } = require('../../lib/eventStatus.cjs');
const { assert } = require('../lib/errors');

async function expireBookings({ userId, eventId, bookingId } = {}) {
  // Request handlers release only relevant holds; the background job still sweeps globally.
  const scope = { ...(userId ? { userId } : {}), ...(eventId ? { eventId } : {}), ...(bookingId ? { _id: bookingId } : {}) };
  const expired = await Booking.find({ ...scope, status: 'HOLD', expiresAt: { $lte: new Date() } }).select('_id').limit(500).lean();
  const report = { expired: 0, failed: 0 };
  for (const item of expired) {
    // Mỗi đơn một transaction và lỗi của đơn nào giữ ở đơn đó: một đơn dữ liệu lệch (quotaHold đã về 0 do sửa tay)
    // không được chặn việc nhả chỗ các đơn khác, việc giữ chỗ của người khác hay việc duyệt chuyển khoản.
    try {
      const released = await transaction(async (session) => {
        const booking = await Booking.findOneAndUpdate({ _id: item._id, status: 'HOLD', expiresAt: { $lte: new Date() } }, { $set: { status: 'EXPIRED' } }, { session, new: true });
        if (!booking) return false;
        const category = await EventCategory.findOneAndUpdate({ _id: booking.categoryId, quotaHold: { $gte: 1 } }, { $inc: { quotaHold: -1 } }, { session });
        assert(category, 409, 'Inconsistent held quota; reconciliation required.');
        return true;
      });
      if (released) report.expired += 1;
    } catch (error) {
      report.failed += 1;
      console.error(`Không nhả được chỗ của đơn ${item._id}, cần đối soát tay:`, error.message);
    }
  }
  return report;
}
// Số BIB ngắn, theo thứ tự trong từng cự ly: 21K-0001, 21K-0002... Vé cấp trước P23 giữ BIB cũ.
// Số đã bị dùng (ban tổ chức sửa tay, đổi mã cự ly) thì lấy số kế tiếp, để không vướng index unique_bib_per_event.
async function nextBibNumber(category, session) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const counter = await BibCounter.findOneAndUpdate({ eventId: category.eventId, categoryId: category._id },
      { $inc: { seq: 1 } }, { session, new: true, upsert: true });
    const bibNumber = category.code.slice(0, 12) + '-' + String(counter.seq).padStart(4, '0');
    if (!await Registration.exists({ eventId: category.eventId, bibNumber }).session(session)) return bibNumber;
  }
  assert(false, 409, 'Chưa cấp được số BIB. Vui lòng thử thanh toán lại.');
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
    payment: { bookingId: booking._id, transactionId, paymentMethod: method, paidAmount: booking.finalAmount },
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
module.exports = { expireBookings, completeBooking };

