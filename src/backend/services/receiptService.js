// Biên lai (P26) cho đơn vé đã trả và lệnh nạp ví đã duyệt. Chỉ chủ đơn xem được: mọi truy vấn đều lọc theo userId của
// phiên đăng nhập, nên đơn của người khác trả 404 như đơn không tồn tại (không lộ việc đơn đó có thật).
// Biên lai chỉ gồm thông tin để đối chiếu thanh toán; không có mã QR vé hay tài khoản nhận tiền của ban tổ chức.
const Booking = require('../models/Booking');
const PaymentRequest = require('../models/PaymentRequest');
const Registration = require('../models/Registration');
const User = require('../models/User');
const ERROR_CODES = require('../lib/errorCodes');
const { httpError } = require('../lib/errors');

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
// Đơn cũ chưa có bản chụp: giữ tên hai gói cũ và tổng tiền đã thu, không tra cấu hình giải hiện tại.
const ADDON_NAMES = { photoPackage: 'Gói ảnh', pastaParty: 'Pasta party' };

const notFound = () => httpError(404, 'Không tìm thấy biên lai.', ERROR_CODES.RECEIPT_NOT_FOUND);

async function buyerOf(userId) {
  const user = await User.findById(userId).select('fullName email').lean();
  return { fullName: user?.fullName ?? '', email: user?.email ?? '' };
}

async function bookingReceipt(userId, id) {
  const booking = await Booking.findOne({ _id: id, userId, status: 'PAID' })
    .populate('eventId', 'name dateInfo.raceDate location.city location.venue')
    .populate('categoryId', 'name distance')
    .lean();
  if (!booking) throw notFound();
  const [registration, approved, buyer] = await Promise.all([
    Registration.findOne({ 'payment.bookingId': booking._id, userId }).select('createdAt payment').lean(),
    PaymentRequest.findOne({ bookingId: booking._id, kind: 'BOOKING', status: 'APPROVED' })
      .select('bankReference confirmationSource reviewedAt')
      .lean(),
    buyerOf(userId),
  ]);
  const eventName = booking.eventId?.name ?? 'Giải chạy';
  const categoryName = booking.categoryId?.name ?? 'Cự ly';
  const lines = [{ label: `Vé ${categoryName} · ${eventName}`, amount: booking.price }];
  if (Array.isArray(booking.addonSnapshot)) {
    for (const item of booking.addonSnapshot) lines.push({ label: `Dịch vụ thêm: ${item.name}`, amount: item.price });
  } else {
    const addons = Object.entries(ADDON_NAMES).filter(([key]) => booking.addons?.[key]).map(([, name]) => name);
    const addonsAmount = booking.totalAmount - booking.price;
    if (addonsAmount > 0) lines.push({ label: `Dịch vụ thêm: ${addons.join(', ') || 'khác'}`, amount: addonsAmount });
  }
  const byTransfer = booking.paymentMethod === 'VIETQR';
  return {
    kind: 'booking',
    receiptNo: `BL-${booking.orderCode}`,
    orderCode: booking.orderCode,
    issuedAt: registration?.createdAt ?? approved?.reviewedAt ?? booking.updatedAt,
    buyer,
    runnerName: booking.runnerInfo?.fullName ?? '',
    event: {
      name: eventName,
      raceDate: booking.eventId?.dateInfo?.raceDate ?? null,
      city: booking.eventId?.location?.city ?? '',
      venue: booking.eventId?.location?.venue ?? '',
    },
    category: { name: categoryName, distance: booking.categoryId?.distance ?? null },
    lines,
    subtotal: booking.totalAmount,
    pointsDiscount: booking.pointsDiscount ?? 0,
    total: booking.finalAmount,
    paymentMethod: booking.paymentMethod,
    // Mã giao dịch ngân hàng chỉ có khi trả bằng chuyển khoản; trả bằng ví thì tiền đi qua sổ cái nội bộ.
    bankReference: byTransfer ? approved?.bankReference ?? registration?.payment?.transactionId ?? null : null,
    confirmationSource: byTransfer ? approved?.confirmationSource ?? null : null,
  };
}

async function topupReceipt(userId, id) {
  const payment = await PaymentRequest.findOne({ _id: id, userId, kind: 'TOPUP', status: 'APPROVED' }).lean();
  if (!payment) throw notFound();
  const amount = payment.receivedAmount ?? payment.amount;
  const code = payment.transferCode ?? String(payment._id).slice(-8).toUpperCase();
  return {
    kind: 'topup',
    receiptNo: `BL-${code}`,
    transferCode: payment.transferCode ?? null,
    issuedAt: payment.reviewedAt ?? payment.updatedAt,
    buyer: await buyerOf(userId),
    lines: [{ label: `Nạp tiền vào ví RunFurther · mã ${code}`, amount }],
    subtotal: amount,
    pointsDiscount: 0,
    total: amount,
    paymentMethod: 'BANK_TRANSFER',
    bankReference: payment.bankReference ?? null,
    confirmationSource: payment.confirmationSource ?? 'MANUAL',
  };
}

const BUILDERS = { booking: bookingReceipt, topup: topupReceipt };

/**
 * Dựng biên lai của một đơn vé đã trả hoặc một lệnh nạp ví đã duyệt.
 * @param {{ userId: string, kind: string, id: string }} input Người xem (từ phiên đăng nhập), loại biên lai và id.
 * @returns {Promise<object>} Dữ liệu biên lai.
 */
async function getReceipt({ userId, kind, id }) {
  const build = Object.hasOwn(BUILDERS, kind) ? BUILDERS[kind] : null;
  if (!build || !OBJECT_ID_PATTERN.test(String(id))) throw notFound();
  return build(userId, id);
}

module.exports = { getReceipt };
