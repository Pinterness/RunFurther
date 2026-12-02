'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import Modal from './Modal';
import { ticketStatuses as labels } from '../../lib/statusLabels';
import { formatDate } from '../../lib/format';
import { certificateHref, certificateState } from '../../lib/certificate';
export default function TicketCard({ ticket }) {
  const [open, setOpen] = useState(false), [qr, setQr] = useState(''), [error, setError] = useState('');
  // Giải bị ban tổ chức hủy thì vé không còn dùng để nhận kit hay vào cổng: không hiện QR, nhãn ghi rõ giải đã hủy.
  const eventCancelled = ticket.eventId?.status === 'CANCELLED';
  const valid = !eventCancelled && ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'].includes(ticket.status);
  const statusLabel = eventCancelled ? 'Giải đã hủy' : labels[ticket.status] || ticket.status;
  useEffect(() => {
    let active = true;
    setQr(''); setError('');
    if (open && valid && ticket.qrToken) QRCode.toDataURL(ticket.qrToken, { width: 280, margin: 2, errorCorrectionLevel: 'M' }).then(value => { if (active) setQr(value); }).catch(() => { if (active) setError('Không tạo được mã QR. Vui lòng mở lại vé.'); });
    return () => { active = false; };
  }, [open, valid, ticket.qrToken]);
  return <><article className="runner-ticket"><div className="ticket-distance"><span>{ticket.categoryId?.distance ?? '—'}</span><small>km</small></div><div className="ticket-info"><span className={'ticket-status ' + (valid ? 'status-valid' : '')}>{statusLabel}</span><h4>{ticket.eventId?.name || 'Giải chạy'}</h4><p>{ticket.eventId?.dateInfo?.raceDate ? formatDate(ticket.eventId.dateInfo.raceDate) : 'Chờ công bố'} · {ticket.eventId?.location?.city}</p><small>{ticket.categoryId?.name} · Áo {ticket.logistics?.shirtSize}{certificateState(ticket) === 'READY' ? ` · Thời gian chip ${ticket.finishResult.chipTime}` : ''}</small></div><div className="ticket-bib"><small>BIB của bạn</small><strong>{ticket.bibNumber || 'Đang cấp'}</strong><button className="text-action" onClick={() => setOpen(true)}>Xem vé</button>{/* Đã có thời gian chip thì mở được chứng nhận hoàn thành để in hoặc lưu PDF. */}{certificateState(ticket) === 'READY' && <Link className="text-action ticket-certificate" href={certificateHref(ticket)}>Xem chứng nhận</Link>}{/* Biên lai của đơn đã cấp vé này; vé mua lại trên marketplace không có (đơn gốc là của người bán). */}{ticket.receiptAvailable && <Link className="text-action ticket-certificate" href={'/receipts/booking/' + ticket.payment.bookingId}>Biên lai</Link>}</div></article>{open && <Modal title="Vé tham gia giải chạy" onClose={() => setOpen(false)}><div className="ticket-detail"><p className="section-index">{statusLabel}</p><h3>{ticket.eventId?.name}</h3><p>{ticket.runnerProfile?.fullName}</p>{valid && qr ? <img src={qr} width="280" height="280" alt="Mã QR vé để nhân sự kiểm tra" /> : <p>{valid ? error || (ticket.qrToken ? 'Đang tạo mã QR...' : 'Vé chưa có mã QR. Vui lòng liên hệ ban tổ chức.') : eventCancelled ? 'Mã QR không còn dùng được vì giải đã hủy.' : 'Mã QR không khả dụng khi vé bị hủy hoặc đang chuyển nhượng.'}</p>}<strong>{ticket.bibNumber}</strong><p>Race-kit: {ticket.logistics?.raceKitIssued ? 'Đã nhận' : 'Chưa nhận'} · Check-in: {ticket.logistics?.hasCheckedIn ? 'Đã check-in' : 'Chưa check-in'}</p>{qr && valid && <a className="button-dark" download={'RunFurther-' + ticket.bibNumber + '.png'} href={qr}>Tải mã QR</a>}{/* Giải đã hủy không còn trang công khai (404), nên không đưa link. */}{ticket.eventId?.slug && !eventCancelled && <Link className="text-action" href={'/events/' + ticket.eventId.slug}>Xem thông tin giải</Link>}</div></Modal>}</>;
}
