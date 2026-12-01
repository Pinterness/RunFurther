'use client';
import { API_BASE_URL, readApiJson } from '../../../lib/apiUrl';
import { useState } from 'react';
import { ticketStatuses } from '../../../lib/statusLabels';
import { distanceNote } from '../../../lib/format';

// API mới trả `tickets` (danh sách). Server cũ chỉ trả một `ticket`; vẫn đọc được để trang không hỏng
// trong lúc Vercel đã cập nhật mà Render chưa.
function ticketsOf(data) {
  if (Array.isArray(data.tickets)) return data.tickets;
  if (!data.ticket) return [];
  return [{ ...data.ticket, raceKitIssued: Boolean(data.ticket.raceKitIssued ?? data.ticket.logistics?.raceKitIssued) }];
}

export default function LookupBibPage() {
  const [query, setQuery] = useState('');
  const [tickets, setTickets] = useState([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  async function lookup(event) {
    event.preventDefault(); setLoading(true); setTickets([]); setMessage('');
    try {
      const response = await fetch((API_BASE_URL) + '/registrations/lookup?query=' + encodeURIComponent(query.trim()));
      const data = await readApiJson(response);
      if (!response.ok) throw new Error(data.message);
      setTickets(ticketsOf(data));
    } catch (error) { setMessage(error.message); }
    finally { setLoading(false); }
  }
  return <div className="page lookup-page"><section className="form-card">
    <p className="eyebrow">SẴN SÀNG CHO NGÀY CHẠY</p><h1>Tra cứu BIB</h1>
    <p>Tìm lại thông tin đăng ký và tình trạng nhận race kit của bạn.</p>
    <form onSubmit={lookup}>
      <div className="field"><label htmlFor="query">BIB, email hoặc số điện thoại đăng ký</label><input id="query" value={query} onChange={event => setQuery(event.target.value)} required maxLength={120} /></div>
      <button className="button button-dark" disabled={loading}>{loading ? 'Đang tìm...' : 'Tra cứu'}</button>
    </form>
    {message && <p className="notice notice-error" role="alert">{message}</p>}
    {/* Vùng aria-live luôn có sẵn trong trang, chỉ đổi nội dung bên trong: trình đọc màn hình hay bỏ qua vùng live vừa được chèn. */}
    <div className="lookup-results" aria-live="polite">{tickets.length > 0 && <>
      {tickets.length > 1 && <p className="lookup-count">Tìm thấy {tickets.length} vé.</p>}
      {tickets.map((ticket, index) => <article className="lookup-result" key={`${ticket.bibNumber}-${index}`}>
        <h2>{ticket.eventName}</h2>
        <p>{ticket.fullName} · BIB {ticket.bibNumber || 'chưa có'}</p>
        <p>{ticket.category}{distanceNote(ticket.category, ticket.distance)} · {ticketStatuses[ticket.status] || ticket.status}</p>
        <p>Race-kit: {ticket.raceKitIssued ? 'Đã nhận' : 'Chưa nhận'}</p>
      </article>)}
    </>}</div>
  </section></div>;
}
