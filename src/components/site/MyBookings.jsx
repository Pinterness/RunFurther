'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { groupBookings, rebookHref, resumeHref } from '../../lib/bookingGroups';
import { formatDateTime, formatVnd } from '../../lib/format';

const CLOSED_LIMIT = 5;
const REASONS = {
  EXPIRED: 'Hết thời gian giữ chỗ',
  CANCELLED: 'Đơn đã hủy',
  REJECTED: 'Chủ giải từ chối đối soát',
  EXPIRED_IN_REVIEW: 'Hết giờ khi chuyển khoản còn chờ đối soát',
};
const HOLDING_LABELS = {
  PENDING: 'Đã gửi đối soát · chờ xác nhận',
  REJECTED: 'Bị từ chối đối soát · chỉ còn trả bằng ví',
};

// Giờ hiện tại, cập nhật mỗi 30 giây để số phút giữ chỗ tự giảm và đơn quá giờ tự chuyển sang nhóm hết hạn.
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

// Tên giải, mã đơn và số tiền; kèm ghi chú của chủ giải nếu có. id để nút của dòng đọc kèm tên giải
// (nhiều dòng cùng có nút "Đặt lại" hay "Tiếp tục thanh toán", trình đọc màn hình cần biết nút thuộc đơn nào).
function Summary({ booking, note }) {
  return <span id={'booking-' + booking._id}><span><strong>{booking.eventId?.name || 'Giải không còn hiển thị'}</strong><small>{booking.orderCode} · {formatVnd(booking.finalAmount)}</small></span>{note && <small className="booking-note">Lý do: {note}</small>}</span>;
}

// Nhóm "Đang giữ chỗ": đơn chưa thanh toán còn hạn, nút "Tiếp tục thanh toán" mở lại đúng đơn ở bước thanh toán.
// payments: yêu cầu đối soát của người dùng (loadPaymentReviews), để biết đơn nào đã gửi hoặc bị từ chối.
// onCancel(booking): mở hộp hủy giữ chỗ (P24) cho người chọn nhầm cự ly; đơn đã báo chuyển khoản thì không có nút này.
export function HoldingBookings({ bookings, payments, onCancel }) {
  const { holding } = groupBookings(bookings, useNow(), payments);
  if (!holding.length) return null;
  return <section className="pending-bookings booking-group booking-group-holding" aria-labelledby="holding-bookings-title">
    <h3 id="holding-bookings-title">Đang giữ chỗ</h3>
    <p className="booking-group-hint">Hoàn tất thanh toán trước khi hết giờ giữ chỗ. Chuyển khoản đã gửi đối soát thì chờ xác nhận, không chuyển lần nữa.</p>
    {holding.map(({ booking, minutesLeft, review, note }) => {
      const href = resumeHref(booking);
      return <div key={booking._id}>
        <Summary booking={booking} note={note} />
        <span className="booking-actions">
          <span className="ticket-status">{HOLDING_LABELS[review] || (minutesLeft === null ? 'Chưa cấp vé' : `Chưa cấp vé · còn ${minutesLeft} phút`)}</span>
          {/* Đã gửi đối soát thì chỉ xem lại đơn: màn thanh toán khóa nút trả tiền để không trả hai lần. */}
          {href && <Link className="button-dark" href={href} aria-describedby={'booking-' + booking._id}>{review === 'PENDING' ? 'Xem đơn' : 'Tiếp tục thanh toán'}</Link>}
          {onCancel && review !== 'PENDING' && <button type="button" className="text-action" onClick={() => onCancel(booking)} aria-describedby={'booking-' + booking._id}>Hủy giữ chỗ</button>}
        </span>
      </div>;
    })}
  </section>;
}

// Nhóm "Hết hạn / bị từ chối": vài đơn gần nhất, có lý do chủ giải ghi khi từ chối, nút "Đặt lại" mở màn đặt vé mới.
// Đơn hết giờ khi chuyển khoản còn chờ đối soát thì không có nút "Đặt lại": người dùng có thể đã chuyển tiền, đặt lại
// là trả hai lần cho một suất; họ cần liên hệ chủ giải để được xác nhận hoặc hoàn tiền.
export function ClosedBookings({ bookings, payments }) {
  const { closed } = groupBookings(bookings, useNow(), payments);
  if (!closed.length) return null;
  const shown = closed.slice(0, CLOSED_LIMIT);
  return <section className="pending-bookings booking-group booking-group-closed" aria-labelledby="closed-bookings-title">
    <h3 id="closed-bookings-title">Hết hạn / bị từ chối</h3>
    {shown.map(({ booking, reason, note }) => {
      const href = reason === 'EXPIRED_IN_REVIEW' ? null : rebookHref(booking);
      return <div key={booking._id}>
        <Summary booking={booking} note={reason === 'EXPIRED_IN_REVIEW' ? 'Nếu bạn đã chuyển khoản, đừng đặt lại hay chuyển thêm; liên hệ chủ giải để được xác nhận hoặc hoàn tiền.' : note} />
        <span className="booking-actions">
          <span className="ticket-status">{REASONS[reason]}{booking.createdAt ? ` · đặt lúc ${formatDateTime(booking.createdAt)}` : ''}</span>
          {href && <Link className="text-action" href={href} aria-describedby={'booking-' + booking._id}>Đặt lại</Link>}
        </span>
      </div>;
    })}
    {closed.length > shown.length && <p className="booking-group-hint">Còn {closed.length - shown.length} đơn cũ hơn không hiển thị.</p>}
  </section>;
}
