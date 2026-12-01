'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { groupBookings, rebookHref, resumeHref } from '../../lib/bookingGroups';
import { formatDateTime, formatVnd } from '../../lib/format';

const CLOSED_LIMIT = 5;
const REASONS = { EXPIRED: 'Hết thời gian giữ chỗ', CANCELLED: 'Đơn đã hủy' };

// Giờ hiện tại, cập nhật mỗi 30 giây để số phút giữ chỗ tự giảm và đơn quá giờ tự chuyển sang nhóm hết hạn.
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Summary({ booking }) {
  return <span><strong>{booking.eventId?.name || 'Giải không còn hiển thị'}</strong><small>{booking.orderCode} · {formatVnd(booking.finalAmount)}</small></span>;
}

// Nhóm "Đang giữ chỗ": đơn chưa thanh toán còn hạn, nút "Tiếp tục thanh toán" mở lại đúng đơn ở bước thanh toán.
export function HoldingBookings({ bookings }) {
  const { holding } = groupBookings(bookings, useNow());
  if (!holding.length) return null;
  return <section className="pending-bookings booking-group booking-group-holding" aria-labelledby="holding-bookings-title">
    <h3 id="holding-bookings-title">Đang giữ chỗ</h3>
    <p className="booking-group-hint">Hoàn tất thanh toán trước khi hết giờ giữ chỗ. Chuyển khoản đã gửi đối soát thì chờ chủ giải xác nhận, không chuyển lần nữa.</p>
    {holding.map(({ booking, minutesLeft }) => {
      const href = resumeHref(booking);
      return <div key={booking._id}>
        <Summary booking={booking} />
        <span className="booking-actions">
          <span className="ticket-status">{minutesLeft === null ? 'Chưa cấp vé' : `Chưa cấp vé · còn ${minutesLeft} phút`}</span>
          {href && <Link className="button-dark" href={href}>Tiếp tục thanh toán</Link>}
        </span>
      </div>;
    })}
  </section>;
}

// Nhóm "Hết hạn / đã hủy": vài đơn gần nhất, nút "Đặt lại" mở màn đặt vé mới của giải đó.
export function ClosedBookings({ bookings }) {
  const { closed } = groupBookings(bookings, useNow());
  if (!closed.length) return null;
  const shown = closed.slice(0, CLOSED_LIMIT);
  return <section className="pending-bookings booking-group booking-group-closed" aria-labelledby="closed-bookings-title">
    <h3 id="closed-bookings-title">Hết hạn / đã hủy</h3>
    {shown.map(({ booking, reason }) => {
      const href = rebookHref(booking);
      return <div key={booking._id}>
        <Summary booking={booking} />
        <span className="booking-actions">
          <span className="ticket-status">{REASONS[reason]}{booking.createdAt ? ` · đặt lúc ${formatDateTime(booking.createdAt)}` : ''}</span>
          {href && <Link className="text-action" href={href}>Đặt lại</Link>}
        </span>
      </div>;
    })}
    {closed.length > shown.length && <p className="booking-group-hint">Còn {closed.length - shown.length} đơn cũ hơn không hiển thị.</p>}
  </section>;
}
