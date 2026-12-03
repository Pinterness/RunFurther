// P24 · Hủy vé và hoàn tiền vào ví. Chính sách do ba chuyên gia chốt ngày 03-12:
// - tự hủy tới 7 ngày trước ngày chạy, hoàn 100% số đã trả; giải bị hủy thì hoàn 100% bất kể hạn;
// - đơn trả qua chuyển khoản thì tiền đang ở ngân hàng chủ giải, nên tiền hoàn vào phần ví bị khóa (chỉ mua vé,
//   không rút) và ghi chủ giải còn nợ nền tảng (Refund.organizerOwes);
// - trả lại điểm đã dùng, thu lại điểm thưởng; tự hủy mà điểm thưởng đã tiêu thì phần thiếu trừ vào tiền hoàn;
// - vé đã bán lại qua marketplace thì người giữ không tự hủy; giải bị hủy thì hoàn người giữ đúng giá gốc;
// - mỗi tài khoản tự hủy tối đa 2 lần trong 90 ngày.
// Chống hoàn đôi bằng ba lớp: đổi trạng thái đơn và vé bằng lệnh có điều kiện, Ledger idempotencyKey 'refund:<bookingId>'
// (unique), và Refund.bookingId (unique). Mọi bước nằm trong một transaction: lỗi ở bất kỳ bước nào thì quay lui hết.
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Event = require('../models/Event');
const EventCategory = require('../models/EventCategory');
const Registration = require('../models/Registration');
const RunPoints = require('../models/RunPoints');
const Refund = require('../models/Refund');
const transaction = require('./transaction');
const { changeBalance } = require('./walletService');
const { assert, httpError } = require('../lib/errors');
const ERROR_CODES = require('../lib/errorCodes');
const MarketplaceListing = require('../models/MarketplaceListing');
const PaymentRequest = require('../models/PaymentRequest');
const SepayReceipt = require('../models/SepayReceipt');
const Wallet = require('../models/Wallet');
const { isConnectionError } = require('./bookingService');

const { CANCEL_DEADLINE_DAYS, cancelDeadline } = require('../../lib/cancellationPolicy.cjs');

const DAY_MS = 86400000;
const SELF_CANCEL_LIMIT = 2;
const SELF_CANCEL_WINDOW_DAYS = 90;
const POINT_VALUE_VND = 1000;
const VND_PER_AWARDED_POINT = 50000;

// Khóa giải trong transaction (tăng activityRevision) để hủy vé xếp hàng với điểm danh, rao bán, mua lại và thanh toán,
// vốn cũng khóa giải. Không lọc theo kiểm duyệt: giải bị ẩn vẫn phải hoàn tiền được.
async function lockEventForRefund(eventId, session) {
  const event = await Event.findOneAndUpdate({ _id: eventId }, { $inc: { activityRevision: 1 } }, { session, new: true });
  assert(event, 404, 'Không tìm thấy giải của đơn này.');
  return event;
}

// Kế hoạch điểm khi hủy: trả điểm đã dùng, thu điểm thưởng. Điểm chỉ thuộc người đặt đơn (booking.userId).
// - holderIsBuyer = false (vé đã bán lại): không trả điểm đã dùng, vì người bán đã nhận tiền bán vé.
// - chargeShortfall = true (tự hủy): điểm thưởng không thu đủ thì phần thiếu trừ vào tiền hoàn.
function planPoints({ booking, holderIsBuyer, chargeShortfall, pointsBalance }) {
  const returned = holderIsBuyer ? booking.pointsDiscount / POINT_VALUE_VND : 0;
  const awarded = Math.floor(booking.finalAmount / VND_PER_AWARDED_POINT);
  const revoked = Math.min(awarded, pointsBalance + returned);
  // lifetimeDrop: điểm tích lũy trọn đời giảm đủ số điểm thưởng của vé khi phần thiếu đã bị trừ bằng tiền (tự hủy);
  // giải bị hủy thì phần không thu lại được vẫn thuộc người chạy nên chỉ trừ phần đã thu.
  return { returned, revoked, shortfall: chargeShortfall ? awarded - revoked : 0, lifetimeDrop: chargeShortfall ? awarded : revoked };
}

/**
 * Tính số tiền và số điểm khi hoàn một đơn đã trả. Dùng chung cho xem trước và hoàn thật, nên hai con số luôn khớp.
 * @param {{ booking: object, registration: object|null, reason: 'SELF_CANCEL'|'EVENT_CANCELLED' }} input
 * @param {import('mongoose').ClientSession|null} session null khi chỉ xem trước.
 */
async function planRefund({ booking, registration, reason }, session) {
  const recipientId = registration ? registration.userId : booking.userId;
  const holderIsBuyer = String(recipientId) === String(booking.userId);
  const paidAmount = registration?.payment?.paidAmount ?? booking.finalAmount;
  const pointsDoc = await RunPoints.findOne({ userId: booking.userId }).select('balance lifetimeEarned').session(session).lean();
  const points = planPoints({ booking, holderIsBuyer, chargeShortfall: reason === 'SELF_CANCEL', pointsBalance: pointsDoc?.balance ?? 0 });
  const pointsShortfallDeducted = Math.min(paidAmount, points.shortfall * POINT_VALUE_VND);
  const amount = paidAmount - pointsShortfallDeducted;
  const paidByTransfer = booking.paymentMethod === 'VIETQR';
  const lockedUsed = booking.walletLockedUsed || 0;
  let lockedAmount;
  if (paidByTransfer) lockedAmount = amount; // tiền ở ngân hàng chủ giải: khóa toàn bộ, kể cả cho người mua lại
  else {
    // Phần khóa đi theo vé (Registration.payment.lockedValue): mỗi lần bán lại, người bán đã nhận phần khóa của mình và
    // phần đó rời khỏi vé; người giữ vé lúc hoàn nhận phần khóa còn lại. Vé tạo trước khi có trường này: người mua gốc
    // dùng walletLockedUsed.
    const ticketLocked = registration?.payment?.lockedValue ?? (holderIsBuyer ? lockedUsed : 0);
    lockedAmount = Math.min(amount, ticketLocked);
  }
  return {
    recipientId, paidAmount, amount, points, pointsShortfallDeducted, lifetimeEarned: pointsDoc?.lifetimeEarned ?? 0, lockedAmount,
    // Chủ giải đã nhận đủ paidAmount; phần trừ do thiếu điểm nền tảng giữ lại bù điểm đã tiêu, nên chủ giải nợ đủ paidAmount.
    organizerOwes: paidByTransfer ? paidAmount : 0,
  };
}

// Ghi phần điểm đã tính ở planRefund vào RunPoints, kèm lịch sử RETURNED/REVOKED.
async function writePoints(booking, { points, lifetimeEarned }, session) {
  const reason = 'Hủy vé ' + booking.orderCode;
  const history = [
    ...(points.returned ? [{ type: 'RETURNED', amount: points.returned, reason, referenceType: 'BOOKING', referenceId: booking._id }] : []),
    ...(points.revoked ? [{ type: 'REVOKED', amount: points.revoked, reason, referenceType: 'BOOKING', referenceId: booking._id }] : []),
  ];
  if (!history.length && !points.lifetimeDrop) return;
  await RunPoints.updateOne({ userId: booking.userId }, {
    $inc: { balance: points.returned - points.revoked, lifetimeEarned: -Math.min(points.lifetimeDrop, lifetimeEarned) },
    $push: { history: { $each: history } },
  }, { session, upsert: true });
}

/**
 * Lõi hoàn tiền một đơn đã trả, dùng chung cho tự hủy và hoàn cả giải. Gọi trong transaction đã khóa giải.
 * @param {{ booking: object, registration: object|null, reason: 'SELF_CANCEL'|'EVENT_CANCELLED', actorId: string|null }} input
 * @param {import('mongoose').ClientSession} session
 * @returns {Promise<object>} Bản ghi Refund vừa tạo.
 */
async function refundPaidBooking({ booking, registration, reason, actorId }, session) {
  if (registration) {
    // Lệnh có điều kiện theo đúng trạng thái vừa đọc: vé vừa bị check-in hay rao bán ở request khác thì không hủy.
    const ticket = await Registration.findOneAndUpdate({ _id: registration._id, status: registration.status },
      { $set: { status: 'CANCELLED' } }, { session, new: true });
    assert(ticket, 409, 'Vé vừa thay đổi. Vui lòng tải lại trang.', ERROR_CODES.BOOKING_NOT_CANCELLABLE);
  }
  const cancelled = await Booking.findOneAndUpdate({ _id: booking._id, status: 'PAID' }, { $set: { status: 'CANCELLED' } }, { session, new: true });
  assert(cancelled, 409, 'Đơn đã được hủy.', ERROR_CODES.BOOKING_NOT_CANCELLABLE);
  await EventCategory.updateOne({ _id: booking.categoryId, quotaSold: { $gte: 1 } }, { $inc: { quotaSold: -1 } }, { session });
  const plan = await planRefund({ booking, registration, reason }, session);
  await writePoints(booking, plan, session);
  if (plan.amount > 0) {
    // allowInactive: ví bị tạm khóa vẫn nhận lại tiền của chính người dùng.
    await changeBalance({ userId: plan.recipientId, amount: plan.amount, type: 'CREDIT', referenceType: 'BOOKING_REFUND', referenceId: booking._id,
      key: 'refund:' + booking._id, allowInactive: true, locked: plan.lockedAmount }, session);
  }
  const [refund] = await Refund.create([{
    bookingId: booking._id, registrationId: registration?._id ?? null, eventId: booking.eventId, recipientId: plan.recipientId, reason,
    paymentMethod: booking.paymentMethod, paidAmount: plan.paidAmount, amount: plan.amount, lockedAmount: plan.lockedAmount,
    pointsReturned: plan.points.returned, pointsRevoked: plan.points.revoked, pointsShortfallDeducted: plan.pointsShortfallDeducted,
    organizerOwes: plan.organizerOwes, settlement: plan.organizerOwes > 0 ? 'OWED' : 'NONE', actorId,
  }], { session });
  return refund;
}

/**
 * Kiểm người chạy có tự hủy được đơn đã trả này không; không được thì ném lỗi có mã riêng.
 * @returns {Promise<'SELF_CANCEL'|'EVENT_CANCELLED'>} Lý do hoàn: giải đã hủy thì không tính hạn và giới hạn số lần.
 */
async function assertPaidCancellable({ booking, registration, event, userId }, session) {
  assert(registration, 409, 'Đơn đã trả nhưng chưa có vé, cần chủ giải đối soát.', ERROR_CODES.BOOKING_NOT_CANCELLABLE);
  assert(String(registration.userId) === String(userId) && registration.status !== 'TRANSFERRED', 409,
    'Vé đã chuyển nhượng cho người khác nên không hủy được.', ERROR_CODES.TICKET_TRANSFERRED);
  assert(registration.status !== 'PENDING_TRANSFER', 409, 'Vé đang rao bán. Gỡ tin rao trước khi hủy vé.', ERROR_CODES.TICKET_LISTED);
  assert(registration.status === 'CONFIRMED' && !registration.logistics?.hasCheckedIn && !registration.logistics?.raceKitIssued, 409,
    'Vé đã check-in hoặc đã nhận race-kit nên không hủy được.', ERROR_CODES.TICKET_USED);
  if (event.status === 'CANCELLED') return 'EVENT_CANCELLED';
  assert(event.status !== 'COMPLETED', 409, 'Giải đã kết thúc nên không tự hủy vé được.', ERROR_CODES.CANCEL_DEADLINE_PASSED);
  assert(Date.now() <= cancelDeadline(event).getTime(), 409,
    `Đã quá hạn tự hủy (${CANCEL_DEADLINE_DAYS} ngày trước ngày chạy). Bạn có thể nhượng vé trên marketplace.`, ERROR_CODES.CANCEL_DEADLINE_PASSED);
  const since = new Date(Date.now() - SELF_CANCEL_WINDOW_DAYS * DAY_MS);
  const recent = await Refund.countDocuments({ recipientId: userId, reason: 'SELF_CANCEL', createdAt: { $gte: since } }).session(session);
  assert(recent < SELF_CANCEL_LIMIT, 409,
    `Mỗi tài khoản chỉ tự hủy tối đa ${SELF_CANCEL_LIMIT} vé trong ${SELF_CANCEL_WINDOW_DAYS} ngày.`, ERROR_CODES.CANCEL_LIMIT_REACHED);
  return 'SELF_CANCEL';
}

// Người dùng đã bấm "Tôi đã chuyển khoản" cho đơn chưa. Giải bật SePay tạo sẵn yêu cầu PENDING ngay lúc giữ chỗ, nên
// PENDING chưa đủ: confirmBooking ghi submittedAt khi người dùng bấm. Yêu cầu tạo trước P24 không có submittedAt thì
// đoán như giao diện (src/lib/bookingGroups.js): được cập nhật sau lúc tạo, hoặc tạo sau đơn hơn 2 giây.
const TRANSFER_SUBMITTED_MESSAGE = 'Bạn đã báo đã chuyển khoản cho đơn này. Hãy chờ chủ giải đối soát, hoặc liên hệ chủ giải nếu chuyển nhầm.';
function transferSubmitted(payment, booking) {
  if (payment.submittedAt) return true;
  const created = new Date(payment.createdAt).getTime(), updated = new Date(payment.updatedAt).getTime();
  return updated > created || created - new Date(booking.createdAt).getTime() > 2000;
}

// Hủy đơn giữ chỗ (HOLD) để chọn lại cự ly ngay, không chờ 10 phút. Không có tiền nào di chuyển: chỉ nhả suất giữ.
async function cancelHold(booking, session) {
  // Khóa giải để xếp hàng với confirmBooking (nút "Tôi đã chuyển khoản" cũng khóa giải): không có cảnh đơn vừa hủy
  // mà yêu cầu chuyển khoản vẫn được ghi nhận.
  await lockEventForRefund(booking.eventId, session);
  const payment = await PaymentRequest.findOne({ bookingId: booking._id, kind: 'BOOKING', status: 'PENDING' }).session(session);
  assert(!payment || !transferSubmitted(payment, booking), 409, TRANSFER_SUBMITTED_MESSAGE, ERROR_CODES.TRANSFER_SUBMITTED);
  const cancelled = await Booking.findOneAndUpdate({ _id: booking._id, status: 'HOLD' }, { $set: { status: 'CANCELLED' } }, { session, new: true });
  assert(cancelled, 409, 'Đơn vừa thay đổi trạng thái. Vui lòng tải lại trang.', ERROR_CODES.BOOKING_CHANGED);
  await EventCategory.updateOne({ _id: booking.categoryId, quotaHold: { $gte: 1 } }, { $inc: { quotaHold: -1 } }, { session });
  // Yêu cầu SePay tạo sẵn mà người dùng chưa gửi thì đóng lại; tiền nếu vẫn đến sẽ thành tiền thừa và vào ví.
  if (payment) {
    await PaymentRequest.updateOne({ _id: payment._id, status: 'PENDING' }, {
      $set: { status: 'REJECTED', reviewedAt: new Date(), reviewNote: 'Người dùng đã hủy đơn giữ chỗ.' },
    }, { session });
  }
  return { booking: cancelled.toObject(), alreadyCancelled: false };
}

/**
 * Người chạy hủy đơn của mình: đơn giữ chỗ thì nhả suất, đơn đã trả thì hoàn tiền vào ví. Bấm nhiều lần chỉ hủy một
 * lần: lần sau trả lại kết quả cũ.
 * @param {string} userId Người gọi (phải là người đặt đơn).
 * @param {string} bookingId Đơn cần hủy.
 * @param {{ expectedStatus?: 'HOLD'|'PAID' }} [options] Trạng thái giao diện đang thấy; khác trạng thái thật thì báo
 *   BOOKING_CHANGED, để bấm "hủy giữ chỗ" đúng lúc đơn vừa được trả không thành hủy vé đã trả.
 * @returns {Promise<{ refund?: object, booking?: object, alreadyCancelled: boolean }>}
 */
async function cancelBooking(userId, bookingId, { expectedStatus } = {}) {
  assert(mongoose.isObjectIdOrHexString(bookingId), 404, 'Không tìm thấy đơn.');
  assert(expectedStatus === undefined || ['HOLD', 'PAID'].includes(expectedStatus), 400, 'Trạng thái đơn không hợp lệ.');
  return transaction(async session => {
    const booking = await Booking.findOne({ _id: bookingId, userId }).session(session);
    assert(booking, 404, 'Không tìm thấy đơn.');
    const previous = await Refund.findOne({ bookingId: booking._id }).session(session);
    if (previous) {
      // Đơn đã hoàn cho người giữ vé mua lại thì người bán không xem được bản hoàn của người khác.
      assert(String(previous.recipientId) === String(userId), 409, 'Vé đã chuyển nhượng cho người khác.', ERROR_CODES.TICKET_TRANSFERRED);
      return { refund: previous.toObject(), alreadyCancelled: true };
    }
    if (booking.status === 'CANCELLED') return { booking: booking.toObject(), alreadyCancelled: true };
    assert(!expectedStatus || booking.status === expectedStatus, 409, 'Đơn vừa thay đổi trạng thái. Vui lòng tải lại trang.', ERROR_CODES.BOOKING_CHANGED);
    if (booking.status === 'HOLD') return cancelHold(booking, session);
    assert(booking.status === 'PAID', 409, 'Đơn đã hết hạn, không cần hủy.', ERROR_CODES.BOOKING_NOT_CANCELLABLE);
    const event = await lockEventForRefund(booking.eventId, session);
    // Giới hạn 2 lần tự hủy đếm bằng một lệnh đọc; hai lệnh hủy ở hai giải khác nhau khóa hai giải khác nhau nên không
    // xếp hàng. Ghi một lần vào ví của người hủy để mọi lệnh hủy của cùng một người phải chạy lần lượt (vé 0đ không
    // cộng ví nên trước đây lọt giới hạn).
    await Wallet.updateOne({ userId }, { $set: { updatedAt: new Date() }, $setOnInsert: { balance: 0, currency: 'VND', status: 'ACTIVE' } },
      { session, upsert: true, timestamps: false });
    const registration = await Registration.findOne({ 'payment.bookingId': booking._id }).session(session);
    const reason = await assertPaidCancellable({ booking, registration, event, userId }, session);
    const refund = await refundPaidBooking({ booking, registration, reason, actorId: userId }, session);
    return { refund: refund.toObject(), alreadyCancelled: false };
  });
}

/**
 * Xem trước khi hủy, cho hộp xác nhận: hủy được không, hạn hủy, số tiền hoàn, phần bị khóa và số điểm. Chỉ đọc.
 * @param {string} userId Người gọi (phải là người đặt đơn).
 * @param {string} bookingId Đơn định hủy.
 */
async function previewCancellation(userId, bookingId) {
  assert(mongoose.isObjectIdOrHexString(bookingId), 404, 'Không tìm thấy đơn.');
  const booking = await Booking.findOne({ _id: bookingId, userId });
  assert(booking, 404, 'Không tìm thấy đơn.');
  if (booking.status === 'HOLD') {
    const payment = await PaymentRequest.findOne({ bookingId: booking._id, kind: 'BOOKING', status: 'PENDING' }).lean();
    return payment && transferSubmitted(payment, booking)
      ? { kind: 'HOLD', eligible: false, code: ERROR_CODES.TRANSFER_SUBMITTED, message: TRANSFER_SUBMITTED_MESSAGE }
      : { kind: 'HOLD', eligible: true };
  }
  if (booking.status !== 'PAID') return { kind: booking.status, eligible: false, code: ERROR_CODES.BOOKING_NOT_CANCELLABLE, message: 'Đơn này không còn hủy được.' };
  const event = await Event.findById(booking.eventId).select('status dateInfo').lean();
  assert(event, 404, 'Không tìm thấy giải của đơn này.');
  const registration = await Registration.findOne({ 'payment.bookingId': booking._id }).lean();
  const deadline = cancelDeadline(event);
  let reason;
  try {
    reason = await assertPaidCancellable({ booking, registration, event, userId }, null);
  } catch (error) {
    if (!error.statusCode) throw error;
    const message = error.code === ERROR_CODES.TICKET_USED && event.status === 'CANCELLED'
      ? error.message + ' Giải đã hủy nên chủ giải sẽ hoàn tiền vé này khi bấm hoàn tiền cho tất cả.' : error.message;
    return { kind: 'PAID', eligible: false, code: error.code, message, deadline };
  }
  const plan = await planRefund({ booking, registration, reason }, null);
  return {
    kind: 'PAID', eligible: true, reason, deadline, eventCancelled: event.status === 'CANCELLED', paymentMethod: booking.paymentMethod,
    paidAmount: plan.paidAmount, amount: plan.amount, lockedAmount: plan.lockedAmount,
    pointsReturned: plan.points.returned, pointsRevoked: plan.points.revoked, pointsShortfallDeducted: plan.pointsShortfallDeducted,
  };
}

// Hoàn một đơn của giải đã hủy, trong transaction riêng: đơn lỗi không kéo các đơn khác quay lui.
// Trả 'refunded', hoặc 'already' khi đơn đã được hoàn (tự hủy trước đó, hoặc một lượt bấm khác vừa hoàn xong).
async function refundOneOfCancelledEvent(bookingId, actorId) {
  return transaction(async session => {
    const booking = await Booking.findById(bookingId).session(session);
    const event = await lockEventForRefund(booking.eventId, session);
    assert(event.status === 'CANCELLED', 409, 'Giải chưa bị hủy.', ERROR_CODES.EVENT_NOT_CANCELLED);
    if (booking.status !== 'PAID') return 'already';
    const registration = await Registration.findOne({ 'payment.bookingId': booking._id }).session(session);
    if (!registration || ['CANCELLED', 'TRANSFERRED'].includes(registration.status)) {
      throw httpError(409, 'Đơn đã trả nhưng vé không còn hiệu lực, cần đối soát tay.', ERROR_CODES.REFUND_NEEDS_REVIEW);
    }
    // Vé đang rao bán: gỡ tin rao vì vé sắp bị hủy; người bán vẫn đang giữ vé nên nhận tiền hoàn.
    if (registration.status === 'PENDING_TRANSFER') {
      await MarketplaceListing.updateMany({ registrationId: registration._id, status: 'ACTIVE' }, { $set: { status: 'CANCELLED' } }, { session });
    }
    await refundPaidBooking({ booking, registration, reason: 'EVENT_CANCELLED', actorId }, session);
    return 'refunded';
  });
}

/**
 * Hoàn tiền mọi vé đã trả của một giải đã hủy (nút "Hoàn tiền cho tất cả"). Duyệt từng lô 100 đơn theo _id; chạy lại
 * bao nhiêu lần cũng được, vì mỗi đơn chỉ hoàn một lần.
 * @param {string} eventId Giải đã hủy.
 * @param {string} actorId Chủ giải hoặc Super Admin bấm nút.
 * @returns {Promise<{ refunded: number, alreadyRefunded: number, failed: Array<{ bookingId: string, code: string, message: string }> }>}
 */
async function refundCancelledEvent(eventId, actorId) {
  assert(mongoose.isObjectIdOrHexString(eventId), 404, 'Không tìm thấy giải.');
  const event = await Event.findById(eventId).select('status').lean();
  assert(event, 404, 'Không tìm thấy giải.');
  assert(event.status === 'CANCELLED', 409, 'Chỉ hoàn tất cả khi giải đã bị hủy.', ERROR_CODES.EVENT_NOT_CANCELLED);
  const report = { refunded: 0, alreadyRefunded: 0, failed: [], remaining: 0 };
  // Mỗi lần bấm xử lý tối đa REFUND_CALL_LIMIT đơn (mặc định 300) để request không quá giờ chờ của proxy với giải lớn;
  // còn lại thì báo remaining để bấm tiếp.
  const callLimit = Number(process.env.REFUND_CALL_LIMIT) || 300;
  // Giới hạn chỉ tính đơn hoàn thành công: đơn lỗi (cần đối soát tay) được bỏ qua bằng con trỏ _id, không chiếm lượt của
  // các đơn hợp lệ phía sau (soát chuyên gia P24 vòng 2).
  let lastId = null;
  while (report.refunded < callLimit) {
    const batch = await Booking.find({ eventId, status: 'PAID', ...(lastId ? { _id: { $gt: lastId } } : {}) })
      .sort({ _id: 1 }).limit(100).select('_id').lean();
    if (!batch.length) break;
    for (const { _id } of batch) {
      if (report.refunded >= callLimit) break;
      lastId = _id;
      try {
        const outcome = await refundOneOfCancelledEvent(_id, actorId);
        if (outcome === 'refunded') report.refunded += 1;
      } catch (error) {
        // Mất kết nối DB thì dừng để người bấm thử lại; lỗi của một đơn chỉ ghi lại để đối soát tay.
        if (isConnectionError(error)) throw error;
        report.failed.push({ bookingId: String(_id), code: error.code || 'REFUND_FAILED', message: error.message });
      }
    }
  }
  // Đơn lỗi vẫn PAID nên cũng tính vào số còn lại; trừ ra để chỉ báo những đơn chưa thử tới.
  report.remaining = Math.max(0, await Booking.countDocuments({ eventId, status: 'PAID' }) - report.failed.length);
  // Đã hoàn trước lượt này hoặc bởi một lượt bấm khác chạy cùng lúc: tổng bản hoàn của giải trừ phần lượt này tự hoàn.
  report.alreadyRefunded = Math.max(0, await Refund.countDocuments({ eventId }) - report.refunded);
  return report;
}

// Lý do REVIEW của SePay cho biết tiền đến mà không cấp được vé cho đơn: đơn đã trả hoặc đã hủy, hoặc người chuyển đã có
// vé khác của giải. Các lý do khác (lệch số tiền, sai tài khoản, quá hạn...) cần chủ giải đối soát theo cách cũ.
// PAYMENT_AFTER_EXPIRY: khoản chuyển tới sau hạn giữ chỗ (đơn đã trả bằng cách khác hoặc đã hết hạn); EVENT_NOT_PAYABLE: tiền
// về khi giải đã hủy hoặc đã kết thúc. Cả hai đều là tiền đến mà không cấp vé (soát chuyên gia P24).
const EXCESS_REASONS = Object.freeze(['BOOKING_ALREADY_PAID_OR_CANCELLED', 'ALREADY_REGISTERED', 'PAYMENT_AFTER_EXPIRY', 'EVENT_NOT_PAYABLE']);

/**
 * Chủ giải cộng một khoản tiền thừa SePay vào ví người chuyển (chủ của đơn ghi trong nội dung chuyển khoản). Tiền vào phần
 * bị khóa vì đang nằm ở ngân hàng chủ giải; biên nhận ghi chủ giải còn nợ nền tảng. Bấm nhiều lần chỉ cộng một lần:
 * biên nhận đổi REVIEW → CREDITED bằng lệnh có điều kiện, và Ledger dùng khóa 'sepay-excess:<receiptId>'.
 * @param {{ receiptId: string, eventId: string, actorId: string }} input
 * @returns {Promise<{ receipt: object, alreadyCredited: boolean }>}
 */
async function creditExcessReceipt({ receiptId, eventId, actorId }) {
  assert(mongoose.isObjectIdOrHexString(receiptId), 404, 'Không tìm thấy biên nhận.', ERROR_CODES.RECEIPT_NOT_FOUND);
  return transaction(async session => {
    const receipt = await SepayReceipt.findOne({ _id: receiptId, kind: 'BOOKING', eventId }).session(session);
    assert(receipt, 404, 'Không tìm thấy biên nhận.', ERROR_CODES.RECEIPT_NOT_FOUND);
    if (receipt.status === 'CREDITED') return { receipt: receipt.toObject(), alreadyCredited: true };
    // Khóa giải để xếp hàng với lệnh cấp vé từ một biên nhận SePay trùng giao dịch (completeBooking cũng khóa giải).
    await lockEventForRefund(receipt.eventId, session);
    assert(receipt.status === 'REVIEW' && EXCESS_REASONS.includes(receipt.reason) && receipt.transferType === 'in' &&
      Number.isSafeInteger(receipt.amount) && receipt.amount > 0, 409,
    'Biên nhận này không phải tiền thừa của đơn đã trả, đã hủy hay người đã có vé. Hãy đối soát theo sao kê.', ERROR_CODES.RECEIPT_NOT_EXCESS);
    const booking = await Booking.findOne({ orderCode: receipt.transferCode, eventId: receipt.eventId }).select('userId paymentMethod').session(session);
    assert(booking, 409, 'Không tìm thấy đơn ghi trong nội dung chuyển khoản.', ERROR_CODES.RECEIPT_NOT_EXCESS);
    // Biên nhận có thể chính là khoản đã dùng để cấp vé: mã giao dịch đã duyệt một yêu cầu, hoặc đơn trả bằng chuyển khoản
    // được chủ giải duyệt tay (mã gõ tay có thể khác mã SePay, nên không đối chiếu được). Khi đó không cộng bằng nút này.
    // Đơn trả bằng ví, hay đơn SePay đã xác nhận bằng một biên nhận khác (mã giao dịch khác), thì là chuyển thêm thật.
    // SePay có thể gửi trùng một giao dịch dưới id khác: biên nhận khác cùng tài khoản, cùng mã giao dịch đã được áp dụng
    // hoặc đã cộng ví thì đây là cùng một khoản tiền.
    const maybeSameTransfer = await SepayReceipt.exists({ _id: { $ne: receipt._id }, bankBin: receipt.bankBin, accountNumber: receipt.accountNumber,
      referenceCode: receipt.referenceCode, status: { $in: ['APPLIED', 'CREDITED'] } }).session(session) ||
      await PaymentRequest.exists({ bankReference: receipt.referenceCode }).session(session) ||
      (booking.paymentMethod === 'VIETQR' && await PaymentRequest.exists({ bookingId: booking._id, kind: 'BOOKING', status: 'APPROVED', confirmationSource: { $ne: 'SEPAY' } }).session(session));
    assert(!maybeSameTransfer, 409, 'Đơn này đã được duyệt tay bằng chuyển khoản, nên biên nhận có thể chính là khoản đã dùng để cấp vé. Đối chiếu sao kê; nếu đúng là chuyển thừa thì hoàn tay cho người chuyển.', ERROR_CODES.RECEIPT_MAYBE_SAME_TRANSFER);
    const credited = await SepayReceipt.findOneAndUpdate({ _id: receipt._id, status: 'REVIEW' }, {
      $set: { status: 'CREDITED', creditedTo: booking.userId, creditedBy: actorId, creditedAt: new Date(), organizerOwes: receipt.amount, settlement: 'OWED' },
    }, { session, new: true });
    assert(credited, 409, 'Biên nhận vừa được xử lý ở nơi khác. Vui lòng tải lại.', ERROR_CODES.RECEIPT_NOT_EXCESS);
    await changeBalance({ userId: booking.userId, amount: receipt.amount, type: 'CREDIT', referenceType: 'SEPAY_EXCESS', referenceId: receipt._id,
      key: 'sepay-excess:' + receipt._id, allowInactive: true, locked: receipt.amount }, session);
    // Khoản tiền này đã về ví người chuyển: yêu cầu đối soát đang chờ của đơn không được duyệt để cấp vé lần nữa.
    await PaymentRequest.updateMany({ bookingId: booking._id, kind: 'BOOKING', status: 'PENDING' }, {
      $set: { status: 'REJECTED', reviewedAt: new Date(), reviewNote: 'Khoản chuyển của đơn đã được cộng vào ví người chuyển (tiền thừa), không cấp vé cho đơn này.' },
    }, { session });
    return { receipt: credited.toObject(), alreadyCredited: false };
  });
}

// Số vé chờ hoàn và đã hoàn của một giải, cho nút "Hoàn tiền cho tất cả (N vé)" và bảng đối soát.
async function refundSummary(eventId) {
  assert(mongoose.isObjectIdOrHexString(eventId), 404, 'Không tìm thấy giải.');
  const id = new mongoose.Types.ObjectId(String(eventId));
  const [pending] = await Booking.aggregate([{ $match: { eventId: id, status: 'PAID' } },
    { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$finalAmount' } } }]);
  const [refunded] = await Refund.aggregate([{ $match: { eventId: id } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' },
    organizerOwes: { $sum: { $cond: [{ $eq: ['$settlement', 'OWED'] }, '$organizerOwes', 0] } } } }]);
  // Khoản chuyển khoản người chạy đã báo mà chủ giải chưa đối soát (đơn chưa thành vé nên không có trong pending):
  // tiền có thể đang ở tài khoản giải, cần chủ giải xử lý tay.
  const openBookings = await Booking.find({ eventId: id, status: { $in: ['HOLD', 'EXPIRED', 'CANCELLED'] } }).select('createdAt').lean();
  const openRequests = openBookings.length ? await PaymentRequest.find({ kind: 'BOOKING', status: 'PENDING', bookingId: { $in: openBookings.map(b => b._id) } }).lean() : [];
  const bookingById = new Map(openBookings.map(b => [String(b._id), b]));
  const waiting = openRequests.filter(payment => transferSubmitted(payment, bookingById.get(String(payment.bookingId))));
  const [excess] = await SepayReceipt.aggregate([{ $match: { kind: 'BOOKING', eventId: id, status: 'CREDITED' } },
    { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } }]);
  return {
    pending: { count: pending?.count ?? 0, amount: pending?.amount ?? 0 },
    refunded: { count: refunded?.count ?? 0, amount: refunded?.amount ?? 0, organizerOwes: refunded?.organizerOwes ?? 0 },
    // Tiền thừa SePay đã cộng ví: cũng là khoản chủ giải còn nợ nền tảng.
    excess: { count: excess?.count ?? 0, amount: excess?.amount ?? 0 },
    pendingTransfers: { count: waiting.length, amount: waiting.reduce((sum, payment) => sum + payment.amount, 0) },
  };
}

module.exports = { cancelBooking, previewCancellation, refundPaidBooking, refundCancelledEvent, refundSummary, creditExcessReceipt, EXCESS_REASONS, lockEventForRefund, cancelDeadline, CANCEL_DEADLINE_DAYS };
