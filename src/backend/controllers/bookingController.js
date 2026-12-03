const { lockOperationalEvent } = require('../services/eventPolicy');
const crypto = require('crypto');
const Booking = require('../models/Booking');
const Event = require('../models/Event');
const EventCategory = require('../models/EventCategory');
const Registration = require('../models/Registration');
const RunPoints = require('../models/RunPoints');
const PaymentRequest = require('../models/PaymentRequest');
const transaction = require('../services/transaction');
const { expireBookings, completeBooking, ACTIVE_TICKET_STATUSES } = require('../services/bookingService');
const { assert, httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');
const { PAYABLE_EVENT_STATUSES } = require('../../lib/eventStatus.cjs');
const { paymentInstructions, activeBankAccount, sameBankAccount, MAX_VIETQR_AMOUNT } = require('../services/bankService');
const { runnerDetails } = require('../services/runnerProfileService');
const { automaticTransfer } = require('../config/sepay');
const { cancelBooking, previewCancellation } = require('../services/cancellationService');
const Wallet = require('../models/Wallet');
const Refund = require('../models/Refund');
const { selectAddons } = require('../services/addonService');

function bookingTransfer(booking, event) {
  const instructions = paymentInstructions(booking.bankSnapshot, booking.finalAmount, booking.orderCode);
  const transferBlocked = !sameBankAccount(instructions.bankInfo, activeBankAccount(event));
  return transferBlocked ? { bankInfo: null, vietQrUrl: null, transferBlocked: true, automaticConfirmation: false } : {
    ...instructions, transferBlocked: false,
    automaticConfirmation: automaticTransfer('BOOKING', instructions.bankInfo, booking.eventId?._id || booking.eventId),
  };
}
function publicBooking(booking) {
  const { bankSnapshot, ...value } = booking.toObject?.() ?? booking;
  if (value.eventId?.bankAccountInfo) { value.eventId = { ...value.eventId }; delete value.eventId.bankAccountInfo; }
  return value;
}

async function createBookingHold(req, res, next) {
  try {
    const { eventId, categoryId, runnerInfo, addons = {}, paymentMethod = 'VIETQR', usePoints = false } = req.body;
    assert(eventId && categoryId && runnerInfo, 400, 'Event, category and runner information are required.');
    assert(['fullName', 'email', 'phone'].every(k => typeof runnerInfo[k] === 'string' && runnerInfo[k].trim()), 400, 'Name, email and phone are required.');
    assert(['VIETQR', 'WALLET'].includes(paymentMethod), 400, 'Unsupported payment method.');
    await expireBookings({ eventId });
    const result = await transaction(async session => {
      const now = new Date();
      const event = await lockOperationalEvent(eventId, session);
      assert(event.status === 'REGISTRATION_OPEN' && event.dateInfo.registrationStart <= now && event.dateInfo.registrationEnd > now, 409, 'Registration is not open for this event.');
      // Một tài khoản một vé mỗi giải. Kiểm trong transaction đã khóa giải (lockOperationalEvent tăng activityRevision),
      // nên hai request giữ chỗ cùng lúc bị xếp hàng và request sau thấy đơn của request trước.
      const openHold = await Booking.findOne({ userId: req.userId, eventId, status: 'HOLD', expiresAt: { $gt: now } }).select('_id').session(session).lean();
      if (openHold) {
        throw Object.assign(httpError(409, 'Bạn đang giữ chỗ ở giải này. Hãy thanh toán đơn đang giữ.', errorCodes.BOOKING_HOLD_EXISTS),
          { details: { bookingId: String(openHold._id) } });
      }
      const ticket = await Registration.exists({ userId: req.userId, eventId, status: { $in: ACTIVE_TICKET_STATUSES } }).session(session);
      assert(!ticket, 409, 'Bạn đã có vé giải này. Xem vé trong mục Vé của tôi.', errorCodes.ALREADY_REGISTERED);
      const addonSnapshot = selectAddons(event, addons);
      const category = await EventCategory.findOne({
        _id: categoryId, eventId,
        $expr: { $lt: [{ $add: ['$quotaSold', '$quotaHold'] }, '$quotaTotal'] },
      }).session(session);
      assert(category, 409, 'Category is unavailable or sold out.');
      const details = runnerDetails(runnerInfo, { required: true, minAge: category.rules?.minAge, raceDate: event.dateInfo.raceDate, now });
      const totalAmount = addonSnapshot.reduce((sum, item) => sum + item.price, category.price);
      assert(Number.isSafeInteger(totalAmount), 400, 'Invalid category price.');
      const points = usePoints === true ? await RunPoints.findOne({ userId: req.userId }).session(session) : null;
      const pointsDiscount = Math.min(Math.floor(totalAmount / 2000), Math.floor(points?.balance || 0)) * 1000;
      assert(paymentMethod !== 'VIETQR' || totalAmount - pointsDiscount <= MAX_VIETQR_AMOUNT, 400, 'Tổng tiền vượt giới hạn thanh toán chuyển khoản. Vui lòng liên hệ ban tổ chức.');
      const reserved = await EventCategory.updateOne({ _id: category._id, $expr: { $lt: [{ $add: ['$quotaSold', '$quotaHold'] }, '$quotaTotal'] } }, { $inc: { quotaHold: 1 } }, { session });
      assert(reserved.modifiedCount === 1, 409, 'Category is unavailable or sold out.');
      const [booking] = await Booking.create([{
        orderCode: 'RUN' + crypto.randomBytes(8).toString('hex').toUpperCase(),
        userId: req.userId, eventId, categoryId, runnerInfo: { ...runnerInfo, ...details },
        addons: { photoPackage: addonSnapshot.some(item => item.code === 'photoPackage'), pastaParty: addonSnapshot.some(item => item.code === 'pastaParty') },
        addonSnapshot,
        price: category.price, totalAmount, pointsDiscount, finalAmount: totalAmount - pointsDiscount,
        paymentMethod, status: 'HOLD', expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        bankSnapshot: activeBankAccount(event),
      }], { session });
      if (booking.finalAmount > 0 && paymentMethod === 'VIETQR' && automaticTransfer('BOOKING', booking.bankSnapshot, event._id)) {
        await PaymentRequest.create([{ requestKey: 'BOOKING-' + booking._id, userId: req.userId,
          bookingId: booking._id, kind: 'BOOKING', amount: booking.finalAmount, status: 'PENDING' }], { session });
      }
      return { booking: publicBooking(booking), ...bookingTransfer(booking, event), holdSecondsRemaining: 600 };
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
}

async function confirmBooking(req, res, next) {
  try {
    await expireBookings({ userId: req.userId, bookingId: req.params.bookingId });
    const { paymentMethod = 'VIETQR' } = req.body;
    assert(['VIETQR', 'WALLET'].includes(paymentMethod), 400, 'Unsupported payment method.');
    const result = await transaction(async session => {
      const booking = await Booking.findOne({ _id: req.params.bookingId, userId: req.userId }).session(session);
      assert(booking, 404, 'Booking not found.');
      if (booking.status === 'PAID' || paymentMethod === 'WALLET' || booking.finalAmount === 0) {
        return completeBooking(booking._id, req.userId, 'WALLET', session);
      }
      assert(booking.status === 'HOLD' && booking.expiresAt > new Date(), 409, 'Booking has expired.');
      const event = await lockOperationalEvent(booking.eventId, session);
      assert(PAYABLE_EVENT_STATUSES.includes(event.status), 409, 'Giải không còn nhận thanh toán (chưa mở bán, đã hủy hoặc đã kết thúc).', 'EVENT_NOT_PAYABLE');
      assert(!bookingTransfer(booking, event).transferBlocked, 409, 'Chuyển khoản đã tắt hoặc tài khoản nhận đã thay đổi. Không chuyển theo mã cũ; dùng ví hoặc liên hệ chủ giải nếu đã chuyển tiền.');
      assert(paymentInstructions(booking.bankSnapshot, booking.finalAmount, booking.orderCode).vietQrUrl, 409, 'Đơn chưa có thông tin chuyển khoản hợp lệ. Thanh toán bằng ví hoặc tạo đơn mới sau khi chủ giải cấu hình ngân hàng.');
      const paymentRequest = await PaymentRequest.findOneAndUpdate({ requestKey: 'BOOKING-' + booking._id }, {
        $setOnInsert: { userId: req.userId, bookingId: booking._id, kind: 'BOOKING', amount: booking.finalAmount, status: 'PENDING' },
        $set: { submittedAt: new Date() },
      }, { session, upsert: true, new: true });
      assert(paymentRequest.status !== 'REJECTED', 409, 'Payment was rejected. Contact the organizer.');
      return { pending: true, booking: publicBooking(booking), paymentRequest, message: 'Đã gửi yêu cầu đối soát. Vé chỉ được cấp sau khi xác nhận tiền đã nhận.' };
    });
    if (result.booking) result.booking = publicBooking(result.booking);
    res.status(result.pending ? 202 : 200).json(result);
  } catch (error) { next(error); }
}
async function listMyBookings(req, res, next) {
  try {
    await expireBookings({ userId: req.userId });
    const bookings = await Booking.find({ userId: req.userId }).populate('eventId', 'name slug dateInfo location').populate('categoryId', 'name code distance price').sort({ createdAt: -1 }).limit(100).lean();
    // P24: đơn đã trả rồi hủy có bản hoàn tiền; vé của nó hiện ở thẻ vé kèm số tiền đã hoàn, nhóm đơn không lặp lại.
    const refunded = new Set((await Refund.distinct('bookingId', { bookingId: { $in: bookings.map(b => b._id) }, recipientId: req.userId })).map(String));
    for (const booking of bookings) if (refunded.has(String(booking._id))) booking.refunded = true;
    res.json({ bookings: bookings.map(publicBooking) });
  } catch (error) { next(error); }
}
// Lý do đơn không trả tiền được, để trang thanh toán báo đúng (trước đây luôn báo "bị ẩn hoặc tạm ngừng").
// Kiểm duyệt đứng trước: giải bị ẩn thì người chạy không cần biết trạng thái bên trong của giải.
function blockedReason(event) {
  if (!event || ['HIDDEN', 'SUSPENDED'].includes(event.moderation?.state)) return 'EVENT_UNAVAILABLE';
  if (PAYABLE_EVENT_STATUSES.includes(event.status)) return null;
  if (event.status === 'CANCELLED') return 'EVENT_CANCELLED';
  if (event.status === 'COMPLETED') return 'EVENT_COMPLETED';
  return 'EVENT_NOT_OPEN';
}
async function getBookingById(req, res, next) {
  try {
    await expireBookings({ userId: req.userId, bookingId: req.params.bookingId });
    const booking = await Booking.findOne({ _id: req.params.bookingId, userId: req.userId }).populate('eventId', 'name slug status dateInfo location moderation bankAccountInfo bankTransferEnabled').populate('categoryId', 'name code distance price').lean();
    assert(booking, 404, 'Booking not found.');
    const registration = booking.status === 'PAID' ? await Registration.findOne({ 'payment.bookingId': booking._id, userId: req.userId }).lean() : null;
    const paymentBlockedReason = blockedReason(booking.eventId);
    const paymentBlocked = paymentBlockedReason !== null;
    // moderation chỉ dùng để tính lý do ở trên; lý do kiểm duyệt do Super Admin ghi là nội bộ. Giải bị ẩn thì
    // cũng không trả trạng thái bên trong của giải (soát chuyên gia P23).
    if (booking.eventId) {
      delete booking.eventId.moderation;
      if (paymentBlockedReason === 'EVENT_UNAVAILABLE') delete booking.eventId.status;
    }
    const instructions = bookingTransfer(booking, booking.eventId);
    if (paymentBlocked || booking.status !== 'HOLD' || new Date(booking.expiresAt) <= new Date()) instructions.vietQrUrl = null;
    res.json({ booking: publicBooking(booking), registration, ...instructions, paymentBlocked, paymentBlockedReason, holdSecondsRemaining: Math.max(0, Math.floor((new Date(booking.expiresAt) - Date.now()) / 1000)) });
  } catch (error) { next(error); }
}
// Người chạy hủy đơn của mình (P24): đơn giữ chỗ thì nhả suất, đơn đã trả thì hoàn vào ví. Trả kèm số dư ví mới để
// giao diện cập nhật ngay.
async function cancelMyBooking(req, res, next) {
  try {
    const result = await cancelBooking(req.userId, req.params.bookingId, { expectedStatus: req.body?.expectedStatus });
    const wallet = await Wallet.findOne({ userId: req.userId }).select('balance lockedBalance').lean();
    res.json({ ...result, wallet: { balance: wallet?.balance ?? 0, lockedBalance: wallet?.lockedBalance ?? 0 } });
  } catch (error) { next(error); }
}
// Xem trước khi hủy (P24): hộp xác nhận hiện đúng số tiền sẽ hoàn, phần bị khóa, số điểm và hạn hủy.
async function previewMyCancellation(req, res, next) {
  try { res.set('Cache-Control', 'no-store').json(await previewCancellation(req.userId, req.params.bookingId)); } catch (error) { next(error); }
}
module.exports = { createBookingHold, confirmBooking, listMyBookings, getBookingById, cancelMyBooking, previewMyCancellation };

