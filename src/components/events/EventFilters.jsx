import Form from 'next/form';
import Link from 'next/link';
import { ChevronDown, Search } from 'lucide-react';
import { distanceRanges, exactDistance } from '../../lib/eventFilters';
import './event-filters.css';

export default function EventFilters({ query }) {
  const range = query.range || '';
  const distance = exactDistance(range);
  const hasExtraFilters = Boolean(query.city || (query.sort && query.sort !== 'relevance'));
  const hasFilters = Boolean(query.search || range || hasExtraFilters);
  const options = [['', 'Tất cả'], ...Object.entries(distanceRanges).map(([value, { label }]) => [value, label])];
  if (distance !== null) options.push([range, `${distance.toLocaleString('vi-VN')} km`]);

  return (
    <Form action="/events" className="event-filters" role="search" aria-label="Tìm giải chạy">
      <label className="event-filter-label" htmlFor="event-search">Từ khóa</label>
      <div className="event-search-row">
        <div className="event-search-field">
          <Search size={18} strokeWidth={1.5} aria-hidden="true" />
          <input id="event-search" type="search" name="search" maxLength={120}
            placeholder="Tên giải, địa điểm" defaultValue={query.search || ''} />
        </div>
        <button className="button-dark" type="submit">Tìm giải chạy</button>
      </div>

      <fieldset>
        <legend className="event-filter-label">Cự ly</legend>
        <div className="distance-options">
          {options.map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="range" value={value} defaultChecked={range === value} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="event-filter-tools">
        <details className="event-filter-more" open={hasExtraFilters || undefined}>
          <summary>Bộ lọc thêm <ChevronDown size={18} strokeWidth={1.5} aria-hidden="true" /></summary>
          <div className="event-filter-extra-fields">
            <label className="event-filter-label">
              Thành phố
              <input name="city" maxLength={100} placeholder="Ví dụ: Cần Thơ" defaultValue={query.city || ''} />
            </label>
            <label className="event-filter-label">
              Sắp xếp
              <select name="sort" defaultValue={query.sort || 'relevance'}>
                <option value="relevance">Phù hợp nhất</option>
                <option value="date">Ngày chạy tăng dần</option>
                <option value="newest">Mới đăng gần đây</option>
              </select>
            </label>
          </div>
          <button className="button-dark" type="submit">Áp dụng bộ lọc</button>
        </details>
        {hasFilters && <Link className="event-filter-reset" href="/events">Xóa bộ lọc</Link>}
      </div>
    </Form>
  );
}
