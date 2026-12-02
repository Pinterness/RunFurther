import EventFilters from '../../../components/events/EventFilters';
import Link from 'next/link';
import EventCard from '../../../components/events/EventCard';
import { getEventPage } from '../../../lib/events';
import { distanceRanges, exactDistance } from '../../../lib/eventFilters';
export const metadata = {
  title: 'Giải chạy',
  description: 'Danh sách giải chạy bộ trên khắp Việt Nam: lọc theo thành phố và cự ly, xem thông tin và đăng ký trên RunFurther.',
};

export default async function EventsPage({ searchParams }) {
  const params = await searchParams;
  const apiQuery = Object.fromEntries(['city', 'search', 'page', 'sort'].filter(key => typeof params[key] === 'string' && params[key].trim()).map(key => [key, params[key].trim()]));
  const query = { ...apiQuery };
  const range = params.range || (typeof params.distance === 'string' ? `exact:${params.distance}` : '');
  const distance = exactDistance(range);
  let distanceQuery = {};
  if (typeof range === 'string' && Object.hasOwn(distanceRanges, range)) {
    const { distanceMin, distanceMax } = distanceRanges[range];
    distanceQuery = distanceMax === undefined ? { distanceMin } : { distanceMin, distanceMax };
    query.range = range;
  } else if (distance !== null) {
    distanceQuery = { distance };
    query.range = `exact:${distance}`;
  }
  const { events, pagination } = await getEventPage({ ...apiQuery, ...distanceQuery });
  const pageLink = page => '/events?' + new URLSearchParams({ ...query, page });
  return <div className="page-container"><header className="page-heading"><p className="section-index">MỖI GIẢI CHẠY, MỘT HÀNH TRÌNH</p><h1>Vạch xuất phát tiếp theo.</h1><p>Tìm cung đường và cự ly phù hợp. Viết tiếp câu chuyện của bạn.</p></header><EventFilters key={JSON.stringify(query)} query={query} /><p className="section-description">{pagination.total} giải phù hợp</p><section className="event-grid">{events.map(event => <EventCard event={event} key={event.slug} />)}</section>{!events.length && <p>Không tìm thấy giải phù hợp.</p>}<div className="pagination">{pagination.page > 1 && <Link href={pageLink(pagination.page - 1)}>Trước</Link>}<span>Trang {pagination.page} / {Math.max(1, pagination.totalPages)}</span>{pagination.page < pagination.totalPages && <Link href={pageLink(pagination.page + 1)}>Sau</Link>}</div></div>;
}
