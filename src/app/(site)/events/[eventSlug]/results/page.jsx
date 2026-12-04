import EventPhoto from '../../../../../components/site/EventPhoto';
import Link from 'next/link';
import { formatDate } from '../../../../../lib/format';
import { getEvent, getResults } from '../../../../../lib/events';
// Trạng thái không hoàn thành đứng cuối cự ly, không có hạng và không có giờ.
const RESULT_NAMES = { DNF: 'bỏ cuộc', DNS: 'không xuất phát', DQ: 'truất quyền' };
// Title tab là "Kết quả · tên giải". getEvent được bọc cache của React nên trang không gọi API thêm lần nữa.
export async function generateMetadata({ params }) {
  const { eventSlug } = await params;
  const event = await getEvent(eventSlug);
  return { title: `Kết quả · ${event.name}`, description: `Bảng kết quả và thời gian về đích của ${event.name} trên RunFurther.` };
}

export default async function ResultsPage({ params, searchParams }) {
  const { eventSlug } = await params;
  const values = await searchParams;
  const query = Object.fromEntries(['categoryId', 'gender', 'search', 'page'].filter(key => typeof values[key] === 'string' && values[key]).map(key => [key, values[key]]));
  const [event, data] = await Promise.all([getEvent(eventSlug), getResults(eventSlug, query)]);
  const pageLink = page => '/events/' + eventSlug + '/results?' + new URLSearchParams({ ...query, page });
  return <><section className="event-cover"><EventPhoto src={event.bannerUrl || '/assets/figma/event-trail.png'} alt="" /><div className="event-cover-content"><span className="tag">KẾT QUẢ GIẢI CHẠY</span><h1>{event.name}</h1><p>{formatDate(event.dateInfo.raceDate)}</p></div></section><div className="page-container results-header"><h1>Kết quả thi đấu</h1><p>{data.pagination.total} kết quả phù hợp. Hạng tính trong từng cự ly; chọn giới tính thì tính trong giới tính đó. Người bỏ cuộc (DNF), không xuất phát (DNS) hoặc bị truất quyền (DQ) xếp cuối mỗi cự ly và không có hạng. Giờ súng tính từ lúc bấm súng xuất phát của cự ly; thời gian chip tính từ lúc người chạy qua thảm xuất phát.</p></div><div className="page-container"><form className="results-toolbar"><input name="search" aria-label="Tìm BIB hoặc tên" placeholder="Tìm theo BIB hoặc tên..." defaultValue={query.search || ''} /><select name="categoryId" aria-label="Cự ly" defaultValue={query.categoryId || ''}><option value="">Tất cả cự ly</option>{event.categories.map(category => <option key={category._id} value={category._id}>{category.name}</option>)}</select><select name="gender" aria-label="Giới tính" defaultValue={query.gender || ''}><option value="">Tất cả giới tính</option><option>Nam</option><option>Nữ</option><option>Khác</option></select><button className="button-dark">Tra cứu</button></form><div className="card" style={{ overflowX: 'auto' }}><table className="results-table"><thead><tr><th>Hạng trong cự ly</th><th>BIB</th><th>Họ tên</th><th>Cự ly</th><th>Giới tính</th><th>Thời gian về đích</th></tr></thead><tbody>{data.results.map(row => <tr key={row.bibNumber} className={row.rank === null ? 'result-unranked' : undefined}><td>{row.rank ?? <>{row.resultStatus}<span className="sr-only"> ({RESULT_NAMES[row.resultStatus]}), không xếp hạng</span></>}</td><td>{row.bibNumber}</td><td>{row.fullName}</td><td>{row.category?.name}</td><td>{row.gender}</td><td>{RESULT_NAMES[row.resultStatus] ? <>{row.resultStatus} <small className="result-status-name">{RESULT_NAMES[row.resultStatus]}</small></> : <>{row.gunTime || row.chipTime}<small className="result-status-name"> · {row.gunTime ? 'Giờ súng' : 'Thời gian chip'}</small></>}</td></tr>)}</tbody></table>{!data.results.length && <p style={{ padding: 24 }}>{new Date(event.dateInfo?.raceDate) > new Date() ? `Giải chưa diễn ra. Kết quả sẽ cập nhật sau ngày chạy ${formatDate(event.dateInfo.raceDate)}.` : 'Chưa có kết quả phù hợp.'}</p>}</div><div className="pagination">{data.pagination.page > 1 && <Link href={pageLink(data.pagination.page - 1)}>Trước</Link>}<span>Trang {data.pagination.page}</span>{data.pagination.page < data.pagination.totalPages && <Link href={pageLink(data.pagination.page + 1)}>Sau</Link>}</div></div></>;
}
