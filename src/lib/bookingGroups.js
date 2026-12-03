// Chia đơn đặt vé cho "Vé của tôi" (/account). Đơn PAID đã thành vé (hiện qua /registrations/me) nên bỏ qua.
// - holding: đơn HOLD còn hạn, mở lại màn thanh toán được. minutesLeft làm tròn lên (null nếu không có expiresAt).
//   review: 'PENDING' khi người dùng đã bấm "Tôi đã chuyển khoản" (chờ đối soát, không trả thêm), 'REJECTED' khi chủ
//   giải đã từ chối (chỉ còn trả bằng ví), null khi chưa gửi; note là ghi chú của chủ giải.
// - closed: đơn đã đóng, kèm lý do: EXPIRED, CANCELLED, REJECTED, hoặc EXPIRED_IN_REVIEW (hết giờ giữ chỗ khi chuyển
//   khoản còn chờ đối soát: không được mời đặt lại, vì người dùng có thể đã chuyển tiền).
// payments: GET /wallet/payments (yêu cầu thanh toán của chính người dùng, mới nhất trước).
export function groupBookings(bookings, now = new Date(), payments = []) {
  const holding = [], closed = [];
  for (const booking of bookings ?? []) {
    // Đơn đã trả rồi hủy (refunded, P24) hiện ở thẻ vé "Đã hủy · đã hoàn tiền", không vào nhóm hết hạn.
    if (!['HOLD', 'EXPIRED', 'CANCELLED'].includes(booking.status) || booking.refunded) continue;
    const review = paymentReviewOf(payments, booking);
    const expiresAt = booking.expiresAt ? new Date(booking.expiresAt).getTime() : null;
    const open = booking.status === 'HOLD' && (expiresAt === null || expiresAt > now.getTime());
    const note = review?.note ?? '';
    if (open) {
      const state = review?.status === 'REJECTED' ? 'REJECTED' : review?.status === 'PENDING' && review.submitted ? 'PENDING' : null;
      holding.push({ booking, minutesLeft: expiresAt === null ? null : Math.ceil((expiresAt - now.getTime()) / 60000), review: state, note: state === 'REJECTED' ? note : '' });
    } else if (review?.status === 'REJECTED') closed.push({ booking, reason: 'REJECTED', note });
    else if (booking.status === 'CANCELLED') closed.push({ booking, reason: 'CANCELLED', note: '' });
    else closed.push({ booking, reason: review?.status === 'PENDING' && review.submitted ? 'EXPIRED_IN_REVIEW' : 'EXPIRED', note: '' });
  }
  return { holding, closed };
}

// Khoảng cách tối thiểu giữa lúc tạo đơn và lúc tạo yêu cầu đối soát để coi là người dùng đã bấm nút (luồng thủ công).
const SUBMIT_GAP_MS = 2000;

// Yêu cầu đối soát mới nhất của một đơn: { status, note, submitted } hoặc null. Danh sách API đã xếp mới nhất trước.
// submitted cho biết người dùng đã bấm "Tôi đã chuyển khoản" chưa. Giải có SePay tạo sẵn yêu cầu PENDING ngay lúc giữ
// chỗ (bookingController.createBookingHold), nên PENDING chưa đủ: chỉ tính là đã gửi khi yêu cầu được cập nhật sau
// lúc tạo (bấm nút làm confirmBooking ghi lại yêu cầu), hoặc được tạo sau đơn vài giây (giải chuyển khoản thủ công chỉ
// tạo yêu cầu lúc bấm nút). Thiếu mốc thời gian thì coi là đã gửi: thà khóa nút còn hơn để người dùng trả hai lần.
export function paymentReviewOf(payments, booking) {
  const found = (payments ?? []).find(payment => payment.kind === 'BOOKING' && String(payment.bookingId?._id ?? payment.bookingId) === String(booking?._id));
  if (!found) return null;
  const created = Date.parse(found.createdAt), updated = Date.parse(found.updatedAt), bookingCreated = Date.parse(booking.createdAt);
  const submitted = found.status === 'PENDING' && (Number.isNaN(created) || Number.isNaN(updated) || updated > created
    || (!Number.isNaN(bookingCreated) && created - bookingCreated > SUBMIT_GAP_MS));
  return { status: found.status, note: found.reviewNote || '', submitted };
}

const registerPath = booking => (booking.eventId?.slug ? `/events/${encodeURIComponent(booking.eventId.slug)}/register` : null);

// Màn đặt vé mở lại đúng đơn này ở bước thanh toán.
export function resumeHref(booking) {
  const path = registerPath(booking);
  return path && `${path}?booking=${encodeURIComponent(booking._id)}`;
}

// Màn đặt vé mới của cùng giải.
export const rebookHref = registerPath;

// Tải yêu cầu đối soát đang chờ và đã bị từ chối. Gọi riêng theo trạng thái vì API trả tối đa 100 bản ghi mỗi lần,
// gộp chung với yêu cầu nạp ví thì bản ghi của đơn có thể bị đẩy ra ngoài.
export async function loadPaymentReviews(api) {
  const [pending, rejected] = await Promise.all([api('/wallet/payments?status=PENDING'), api('/wallet/payments?status=REJECTED')]);
  return [...(pending.payments ?? []), ...(rejected.payments ?? [])];
}
