// Tham số URL của trang /events (P31): đọc về một dạng chuẩn, đổi link cũ sang dạng mới, và sinh nhãn cho dải
// "Đang lọc". Dùng chung cho trang (server) và bộ lọc (client), để hai nơi luôn hiểu URL giống nhau.
import { DISTANCE_GROUPS, PRICE_BUCKETS, distanceGroupOf } from './eventFilterOptions.cjs';

export const FILTER_KEYS = ['search', 'city', 'distance', 'distanceMin', 'distanceMax', 'month', 'price', 'phase', 'finished', 'sort'];
export const PHASE_LABELS = { open: 'Đang mở đăng ký', upcoming: 'Sắp mở đăng ký', closed: 'Đã đóng đăng ký', finished: 'Đã diễn ra' };
const SORTS = ['relevance', 'date', 'newest'];

// Khoảng số của bộ lọc cũ (PR #38, tham số range) giữ đúng nghĩa cũ khi đổi sang distanceMin/distanceMax.
const LEGACY_RANGES = {
  short: { distanceMin: '0', distanceMax: '10' },
  medium: { distanceMin: '10', distanceMax: '21' },
  half: { distanceMin: '21', distanceMax: '42' },
  marathon: { distanceMin: '42', distanceMax: '50' },
  ultra: { distanceMin: '50' },
};
const NUMBER = /^\d+(\.\d+)?$/;
const VALID = {
  distance: value => Object.hasOwn(DISTANCE_GROUPS, value),
  distanceMin: value => NUMBER.test(value),
  distanceMax: value => NUMBER.test(value),
  month: value => /^(19\d{2}|[2-9]\d{3})-(0[1-9]|1[0-2])$/.test(value),
  price: value => Object.hasOwn(PRICE_BUCKETS, value),
  phase: value => Object.hasOwn(PHASE_LABELS, value),
  finished: value => value === 'include',
  sort: value => SORTS.includes(value),
};

export function eventsHref(query) {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value));
  const text = params.toString();
  return '/events' + (text ? '?' + text : '');
}

/**
 * Đọc searchParams của trang về dạng chuẩn. Link cũ (?distance=21, ?range=ultra, ?range=exact:21), tham số lặp hoặc
 * giá trị lạ được sửa lại và trả kèm URL chuẩn để trang chuyển hướng 308, nên API không bao giờ nhận hai kiểu lọc
 * mâu thuẫn và người dùng không gặp trang lỗi.
 * @param {Record<string, string|string[]|undefined>} params
 * @returns {{ query: Record<string, string>, redirect: string|null }}
 */
export function normalizeEventQuery(params = {}) {
  const query = {};
  let changed = false;
  for (const key of [...FILTER_KEYS, 'page', 'range']) {
    let value = params[key];
    if (Array.isArray(value)) { value = value[0]; changed = true; }
    if (typeof value !== 'string') continue;
    // Form không JavaScript gửi cả ô để trống (?search=&phase=): bỏ đi và chuyển về URL sạch.
    if (!value.trim()) { changed = true; continue; }
    if (value !== value.trim()) changed = true;
    query[key] = value.trim();
  }
  if (query.range) {
    if (Object.hasOwn(LEGACY_RANGES, query.range)) Object.assign(query, LEGACY_RANGES[query.range]);
    else if (/^exact:\d+(\.\d+)?$/.test(query.range)) query.distance = query.range.slice('exact:'.length);
    delete query.range;
    changed = true;
  }
  if (query.distance && NUMBER.test(query.distance)) {
    const group = distanceGroupOf(Number(query.distance));
    if (group) query.distance = group; else delete query.distance;
    changed = true;
  }
  for (const [key, valid] of Object.entries(VALID)) {
    if (query[key] !== undefined && !valid(query[key])) { delete query[key]; changed = true; }
  }
  // Khoảng km ngược hoặc rỗng (10 đến 5) thì API từ chối và trang sẽ lỗi: gỡ cả hai.
  if (query.distanceMin && query.distanceMax && Number(query.distanceMax) <= Number(query.distanceMin)) {
    delete query.distanceMin; delete query.distanceMax; changed = true;
  }
  if (query.distance && (query.distanceMin || query.distanceMax)) {
    delete query.distanceMin; delete query.distanceMax; changed = true;
  }
  if (query.page !== undefined && (!/^\d+$/.test(query.page) || Number(query.page) < 2)) {
    if (query.page !== '1') changed = true;
    delete query.page;
  }
  if (query.sort === 'relevance' && !query.search) { delete query.sort; changed = true; }
  return { query, redirect: changed ? eventsHref(query) : null };
}

export function monthLabel(month) {
  const [year, index] = month.split('-');
  return `Tháng ${Number(index)}/${year}`;
}

/**
 * 12 tháng kể từ tháng hiện tại theo giờ Việt Nam, kèm tháng đang lọc nếu nằm ngoài khoảng đó.
 * @param {Date} now
 * @param {string} [selected]
 */
export function monthOptions(now, selected) {
  const vietnam = new Date(now.getTime() + 7 * 3600000);
  const months = Array.from({ length: 12 }, (_, offset) => {
    const date = new Date(Date.UTC(vietnam.getUTCFullYear(), vietnam.getUTCMonth() + offset, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  });
  if (selected && !months.includes(selected)) months.unshift(selected);
  return months.map(value => ({ value, label: monthLabel(value) }));
}

function rangeLabel(min, max) {
  const km = value => Number(value).toLocaleString('vi-VN');
  if (min && max) return `${km(min)}–${km(max)} km`;
  return max ? `Dưới ${km(max)} km` : `Từ ${km(min)} km`;
}

/**
 * Các điều kiện đang lọc, theo thứ tự hiển thị trong dải "Đang lọc". Khóa "range" gộp distanceMin và distanceMax.
 * @param {Record<string, string>} query
 * @returns {{ key: string, label: string }[]}
 */
export function activeFilters(query) {
  const items = [];
  if (query.search) items.push({ key: 'search', label: `“${query.search}”` });
  if (query.distance) items.push({ key: 'distance', label: DISTANCE_GROUPS[query.distance].label });
  if (query.distanceMin || query.distanceMax) items.push({ key: 'range', label: rangeLabel(query.distanceMin, query.distanceMax) });
  if (query.city) items.push({ key: 'city', label: query.city });
  if (query.month) items.push({ key: 'month', label: monthLabel(query.month) });
  if (query.price) items.push({ key: 'price', label: PRICE_BUCKETS[query.price].label });
  if (query.phase) items.push({ key: 'phase', label: PHASE_LABELS[query.phase] });
  if (query.finished) items.push({ key: 'finished', label: 'Gồm giải đã diễn ra' });
  return items;
}

export function withoutFilter(query, key) {
  const next = { ...query };
  delete next.page;
  if (key === 'range') { delete next.distanceMin; delete next.distanceMax; } else delete next[key];
  if (key === 'search' && next.sort === 'relevance') delete next.sort;
  return next;
}
