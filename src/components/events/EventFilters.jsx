'use client';
import Form from 'next/form';
import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Search, SlidersHorizontal, X } from 'lucide-react';
import { PRICE_BUCKETS } from '../../lib/eventFilterOptions.cjs';
import { FILTER_KEYS, PHASE_LABELS, activeFilters, eventsHref, withoutFilter } from '../../lib/eventQuery';
import { API_BASE_URL } from '../../lib/apiUrl';
import './event-filters.css';

// Nút cự ly đọc như số BIB: con số người chạy quen gọi, kèm một dòng nói khoảng km thật (khớp src/lib/eventFilterOptions.cjs).
const DISTANCES = [
  ['', 'Tất cả', 'mọi cự ly'],
  ['5k', '5K', 'dưới 7 km'],
  ['10k', '10K', '7 – 20 km'],
  ['half', '21K', 'Half'],
  ['full', '42K', 'Full'],
  ['ultra', 'Ultra', 'trên 42K'],
  ['other', 'Khác', '23 – 40K'],
];
const SEARCH_DELAY_MS = 400;

const pick = query => Object.fromEntries(FILTER_KEYS.map(key => [key, query[key] || '']));
// Chọn nhóm cự ly thì bỏ khoảng số của link cũ, để URL không bao giờ có hai kiểu lọc cự ly.
function withValue(values, key, value) {
  const next = { ...values, [key]: value };
  if (key === 'distance') { next.distanceMin = ''; next.distanceMax = ''; }
  if (key === 'search' && !value && next.sort === 'relevance') next.sort = '';
  return next;
}

function sortOptions(hasKeyword) {
  return hasKeyword
    ? [['', 'Phù hợp nhất'], ['date', 'Ngày chạy gần nhất'], ['newest', 'Mới đăng gần đây']]
    : [['', 'Ngày chạy gần nhất'], ['newest', 'Mới đăng gần đây']];
}

/**
 * Các ô lọc dùng chung cho thanh ngang (máy tính, áp dụng ngay) và bảng trượt (điện thoại, áp dụng khi bấm "Xem").
 * Thanh ngang có name để Form gửi được khi không có JavaScript; bảng trượt nằm ngoài Form nên không cần name.
 */
function FilterFields({ values, onChange, cities, months, idPrefix, named }) {
  const field = key => ({ id: idPrefix + key, value: values[key], onChange: event => onChange(key, event.target.value), ...(named ? { name: key } : {}) });
  const cityNames = cities.map(city => city.name);
  return <>
    <fieldset className="event-distance">
      <legend>Cự ly</legend>
      <div className="event-distance-options">
        {DISTANCES.map(([key, figure, note]) => {
          const pressed = values.distance === key && !(key === '' && (values.distanceMin || values.distanceMax));
          return <button key={key || 'all'} type="submit" {...(named ? { name: 'distance', value: key } : {})} aria-pressed={pressed}
            className="event-distance-chip" onClick={event => { event.preventDefault(); onChange('distance', key); }}>
            {pressed && <Check className="event-distance-check" size={14} strokeWidth={2.5} aria-hidden="true" />}
            <b>{figure}</b>{' '}<small>{note}</small>
          </button>;
        })}
      </div>
      {/* Không có JavaScript: giữ cự ly đang chọn khi bấm "Tìm" (đặt sau các nút để nút được bấm thắng). */}
      {named && values.distance && <input type="hidden" name="distance" value={values.distance} />}
      {named && values.distanceMin && <input type="hidden" name="distanceMin" value={values.distanceMin} />}
      {named && values.distanceMax && <input type="hidden" name="distanceMax" value={values.distanceMax} />}
    </fieldset>
    <div className="event-filter-selects">
      <label htmlFor={idPrefix + 'city'}>Thành phố
        <select {...field('city')}>
          <option value="">Mọi thành phố</option>
          {values.city && !cityNames.includes(values.city) && <option value={values.city}>{values.city}</option>}
          {cities.map(city => <option key={city.name} value={city.name}>{city.name} ({city.count})</option>)}
        </select>
      </label>
      <label htmlFor={idPrefix + 'month'}>Tháng chạy
        <select {...field('month')}>
          <option value="">Mọi tháng</option>
          {months.map(month => <option key={month.value} value={month.value}>{month.label}</option>)}
        </select>
      </label>
      <label htmlFor={idPrefix + 'price'}>Giá vé
        <select {...field('price')}>
          <option value="">Mọi mức giá</option>
          {Object.entries(PRICE_BUCKETS).map(([key, bucket]) => <option key={key} value={key}>{bucket.label}</option>)}
        </select>
      </label>
      <label htmlFor={idPrefix + 'phase'}>Trạng thái đăng ký
        <select {...field('phase')}>
          <option value="">Mọi trạng thái</option>
          {Object.entries(PHASE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
    </div>
    <label className="event-finished-toggle" htmlFor={idPrefix + 'finished'}>
      <input id={idPrefix + 'finished'} type="checkbox" {...(named ? { name: 'finished', value: 'include' } : {})}
        checked={values.finished === 'include'} onChange={event => onChange('finished', event.target.checked ? 'include' : '')} />
      Hiện cả giải đã diễn ra
    </label>
  </>;
}

export default function EventFilters({ query, cities = [], months = [], total = 0 }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const queryKey = eventsHref(query);
  const [values, setValues] = useState(() => pick(query));
  const [sheet, setSheet] = useState(() => pick(query));
  const [sheetTotal, setSheetTotal] = useState(total);
  const [enhanced, setEnhanced] = useState(false);
  const searchTimer = useRef(null);
  const searchFocused = useRef(false);
  const sheetRef = useRef(null);
  const stripRef = useRef(null);
  const countRef = useRef(null);
  const focusAfterRemove = useRef(null);
  const filters = activeFilters(query);
  const filterCount = filters.filter(filter => filter.key !== 'search').length;

  useEffect(() => { setEnhanced(true); }, []);
  // URL đổi (bấm lùi trang, bỏ một điều kiện): đồng bộ lại ô lọc, nhưng không ghi đè từ khóa người dùng đang gõ.
  useEffect(() => {
    setValues(previous => ({ ...pick(query), search: searchFocused.current ? previous.search : (query.search || '') }));
    if (focusAfterRemove.current !== null) {
      const index = focusAfterRemove.current;
      focusAfterRemove.current = null;
      const buttons = stripRef.current?.querySelectorAll('[data-remove]') || [];
      (buttons[Math.min(index, buttons.length - 1)] || countRef.current)?.focus();
    }
    // Chỉ chạy lại khi URL đổi: queryKey là dạng chuỗi của query.
  }, [queryKey]);
  useEffect(() => () => clearTimeout(searchTimer.current), []);

  // Đổi nút, ô chọn, bỏ điều kiện: thêm một mục lịch sử để bấm Lùi quay về bộ lọc trước. Gõ từ khóa thì thay mục hiện
  // tại, để mỗi lần dừng gõ không tạo thêm một mục.
  function apply(next, { replace = false } = {}) {
    clearTimeout(searchTimer.current);
    const href = eventsHref({ ...next, page: '' });
    startTransition(() => (replace ? router.replace(href, { scroll: false }) : router.push(href, { scroll: false })));
  }
  const change = (key, value) => {
    const next = withValue(values, key, value);
    setValues(next);
    apply(next);
  };
  function changeSearch(value) {
    const next = withValue(values, 'search', value);
    setValues(next);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => apply(next, { replace: true }), SEARCH_DELAY_MS);
  }
  function remove(key, index) {
    focusAfterRemove.current = index;
    apply(withoutFilter(query, key));
  }
  const removeLink = (filter, index, props) => <Link href={eventsHref(withoutFilter(query, filter.key))} scroll={false}
    onClick={event => { event.preventDefault(); remove(filter.key, index); }} {...props} />;

  // Bảng trượt trên điện thoại: chỉnh nháp, số giải cập nhật trực tiếp, bấm "Xem" mới áp dụng (kết quả bị bảng che).
  function openSheet() {
    setSheet(pick({ ...query, search: values.search }));
    setSheetTotal(total);
    sheetRef.current?.showModal();
  }
  const sheetKey = eventsHref(sheet);
  useEffect(() => {
    if (!sheetRef.current?.open) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams(Object.entries(sheet).filter(([, value]) => value));
        params.set('limit', '1');
        const response = await fetch(`${API_BASE_URL}/events?${params}`, { signal: controller.signal });
        if (response.ok) setSheetTotal((await response.json()).pagination.total);
      } catch { /* Mạng lỗi: giữ số cũ, bấm "Xem" vẫn áp dụng được. */ }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
    // Chỉ chạy lại khi bộ lọc nháp đổi: sheetKey là dạng chuỗi của sheet.
  }, [sheetKey]);
  function applySheet() {
    sheetRef.current?.close();
    setValues(sheet);
    apply(sheet);
  }

  const hasKeyword = Boolean(values.search.trim());
  const sortValue = !hasKeyword && values.sort === 'date' ? '' : values.sort;
  return <>
    <Form action="/events" className="event-filters" role="search" aria-label="Tìm giải chạy" data-enhanced={enhanced || undefined}
      aria-busy={isPending || undefined} onSubmit={event => { event.preventDefault(); apply(values); }}>
      <div className="event-search-row">
        <label className="event-search-field" htmlFor="event-search">
          <span className="sr-only">Tìm theo tên giải hoặc địa điểm</span>
          <Search size={18} strokeWidth={1.5} aria-hidden="true" />
          <input id="event-search" type="search" name="search" maxLength={120} placeholder="Tên giải, địa điểm" value={values.search}
            onChange={event => changeSearch(event.target.value)} onFocus={() => { searchFocused.current = true; }} onBlur={() => { searchFocused.current = false; }} />
        </label>
        <button className="button-dark" type="submit">Tìm</button>
      </div>
      <div className="event-filter-panel">
        <FilterFields values={values} onChange={change} cities={cities} months={months} idPrefix="event-" named />
        {/* Không có JavaScript: nút gửi ngay dưới các ô lọc, khỏi phải cuộn lên ô từ khóa. */}
        <button className="button-dark event-filter-apply" type="submit">Áp dụng bộ lọc</button>
      </div>
      <div className="event-filter-bar">
        <button type="button" className="event-filter-trigger quiet-button" aria-haspopup="dialog" onClick={openSheet}>
          <SlidersHorizontal size={18} strokeWidth={1.5} aria-hidden="true" />Bộ lọc{filterCount > 0 && ` (${filterCount})`}
        </button>
        <label className="event-sort" htmlFor="event-sort"><span className="event-sort-label">Sắp xếp</span>
          <select id="event-sort" name="sort" value={sortValue} onChange={event => change('sort', event.target.value)}>
            {sortOptions(hasKeyword).map(([value, label]) => <option key={value || 'default'} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
    </Form>

    <div className="event-results-bar">
      {filters.length > 0 && <div className="event-active" ref={stripRef} role="group" aria-label="Điều kiện đang lọc">
        <span className="event-active-title">Đang lọc</span>
        {filters.map((filter, index) => <span key={filter.key}>{removeLink(filter, index, { 'data-remove': true, className: 'event-active-chip',
          'aria-label': 'Bỏ lọc ' + filter.label, children: <>{filter.label}<X size={14} strokeWidth={2} aria-hidden="true" /></> })}</span>)}
        <Link href="/events" scroll={false} className="event-active-clear" onClick={event => { event.preventDefault(); focusAfterRemove.current = 0; apply({}); }}>Xóa tất cả</Link>
      </div>}
      {/* Dòng đếm nhìn thấy (nhận focus khi bỏ điều kiện cuối); trình đọc màn hình chỉ đọc vùng status ẩn khi đã có số. */}
      <p className="event-results-count" tabIndex={-1} ref={countRef}>{isPending ? 'Đang tìm…' : `${total} giải phù hợp`}</p>
      <span className="sr-only" role="status">{isPending ? '' : `${total} giải phù hợp`}</span>
    </div>

    {total === 0 && <div className="event-empty">
      <h2>Chưa có giải nào khớp các điều kiện này.</h2>
      {filters.length > 0
        ? <><p>Thử bỏ bớt một điều kiện:</p><ul>{filters.map((filter, index) => <li key={filter.key}>{removeLink(filter, index, { className: 'quiet-button', children: 'Bỏ lọc ' + filter.label })}</li>)}</ul></>
        : <p>Hiện chưa có giải nào sắp diễn ra. <Link href="/events?finished=include">Xem các giải đã diễn ra</Link></p>}
    </div>}

    {/* Chạm vào nền tối (ngoài bảng) thì đóng, như thói quen trên điện thoại. */}
    <dialog className="event-filter-sheet" ref={sheetRef} aria-labelledby="event-sheet-title"
      onClick={event => { if (event.target === sheetRef.current) sheetRef.current.close(); }}>
      <div className="event-sheet-head">
        <h2 id="event-sheet-title">Bộ lọc</h2>
        <button type="button" className="event-sheet-close" aria-label="Đóng bộ lọc" onClick={() => sheetRef.current?.close()}><X size={20} strokeWidth={1.75} aria-hidden="true" /></button>
      </div>
      <div className="event-sheet-body">
        <FilterFields values={sheet} onChange={(key, value) => setSheet(withValue(sheet, key, value))} cities={cities} months={months} idPrefix="event-sheet-" />
      </div>
      <div className="event-sheet-actions">
        <button type="button" className="quiet-button" onClick={() => setSheet(pick({ search: sheet.search, sort: sheet.sort }))}>Bỏ chọn tất cả</button>
        <button type="button" className="button-dark" onClick={applySheet}>Xem {sheetTotal} giải</button>
        <span className="sr-only" role="status">{sheetTotal} giải phù hợp</span>
      </div>
    </dialog>
  </>;
}
