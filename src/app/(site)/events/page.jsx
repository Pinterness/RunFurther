import Link from 'next/link';
import { permanentRedirect } from 'next/navigation';
import EventFilters from '../../../components/events/EventFilters';
import EventCard from '../../../components/events/EventCard';
import { getEventCities, getEventPage } from '../../../lib/events';
import { activeFilters, eventsHref, monthOptions, normalizeEventQuery, withoutFilter } from '../../../lib/eventQuery';
export const metadata = {
  title: 'Giải chạy',
  description: 'Danh sách giải chạy bộ trên khắp Việt Nam: lọc theo thành phố và cự ly, xem thông tin và đăng ký trên RunFurther.',
};

export default async function EventsPage({ searchParams }) {
  // Link cũ (?distance=21 từ trang chủ, ?range=…) và tham số lạ được đổi về URL chuẩn trước khi gọi API (P31).
  const { query, redirect } = normalizeEventQuery(await searchParams);
  if (redirect) permanentRedirect(redirect);
  // Số giải của mỗi thành phố đếm cùng cách với danh sách: chỉ gồm giải đã xong khi người dùng đang xem chúng.
  const withFinished = query.finished === 'include' || query.phase === 'finished';
  const [{ events, pagination }, cities] = await Promise.all([
    getEventPage(query),
    getEventCities(withFinished ? { finished: 'include' } : {}),
  ]);
  const filters = activeFilters(query);
  const pageLink = page => eventsHref({ ...query, page: page > 1 ? String(page) : '' });
  return <div className="page-container">
    <header className="page-heading"><p className="section-index">MỖI GIẢI CHẠY, MỘT HÀNH TRÌNH</p><h1>Vạch xuất phát tiếp theo.</h1><p>Tìm cung đường và cự ly phù hợp. Viết tiếp câu chuyện của bạn.</p></header>
    <EventFilters query={query} cities={cities} months={monthOptions(new Date(), query.month)} total={pagination.total} />
    <section className="event-grid" aria-label="Danh sách giải chạy">{events.map(event => <EventCard event={event} key={event.slug} />)}</section>
    {!events.length && <div className="event-empty">
      <h2>Chưa có giải nào khớp các điều kiện này.</h2>
      {filters.length > 0 ? <><p>Thử bỏ bớt một điều kiện:</p><ul>{filters.map(filter => <li key={filter.key}><Link className="quiet-button" href={eventsHref(withoutFilter(query, filter.key))}>Bỏ lọc {filter.label}</Link></li>)}</ul></> : <p>Hiện chưa có giải nào sắp diễn ra. <Link href="/events?finished=include">Xem các giải đã kết thúc</Link></p>}
    </div>}
    {pagination.totalPages > 1 && <nav className="pagination" aria-label="Trang danh sách giải">{pagination.page > 1 && <Link href={pageLink(pagination.page - 1)}>Trước</Link>}<span>Trang {pagination.page} / {pagination.totalPages}</span>{pagination.page < pagination.totalPages && <Link href={pageLink(pagination.page + 1)}>Sau</Link>}</nav>}
  </div>;
}
