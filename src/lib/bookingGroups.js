// Chia đơn đặt vé cho "Vé của tôi" (/account). Đơn PAID đã thành vé (hiện qua /registrations/me) nên bỏ qua.
// - holding: đơn HOLD còn hạn, tiếp tục thanh toán được; minutesLeft làm tròn lên, null nếu không có expiresAt.
// - closed: đơn hết hạn hoặc đã hủy, kèm lý do. Đơn HOLD đã quá giờ mà server chưa kịp đổi sang EXPIRED cũng vào đây.
export function groupBookings(bookings, now = new Date()) {
  const holding = [], closed = [];
  for (const booking of bookings ?? []) {
    const expiresAt = booking.expiresAt ? new Date(booking.expiresAt).getTime() : null;
    if (booking.status === 'HOLD') {
      if (expiresAt === null) holding.push({ booking, minutesLeft: null });
      else if (expiresAt > now.getTime()) holding.push({ booking, minutesLeft: Math.ceil((expiresAt - now.getTime()) / 60000) });
      else closed.push({ booking, reason: 'EXPIRED' });
    } else if (booking.status === 'EXPIRED' || booking.status === 'CANCELLED') {
      closed.push({ booking, reason: booking.status });
    }
  }
  return { holding, closed };
}

const registerPath = booking => (booking.eventId?.slug ? `/events/${encodeURIComponent(booking.eventId.slug)}/register` : null);

// Màn đặt vé mở lại đúng đơn này ở bước thanh toán.
export function resumeHref(booking) {
  const path = registerPath(booking);
  return path && `${path}?booking=${encodeURIComponent(booking._id)}`;
}

// Màn đặt vé mới của cùng giải.
export const rebookHref = registerPath;
