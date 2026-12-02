// SEO dùng chung cho metadata của layout, trang giải, sitemap.js và robots.js. Chỉ chạy phía server.
import { formatDate } from './format.js';

const LOCAL_SITE = 'http://localhost:3000';

// Đường dẫn cần đăng nhập hoặc chỉ dành cho nhân sự: không đưa vào sitemap và chặn bot trong robots.txt.
export const PRIVATE_PATHS = ['/admin', '/account', '/messages', '/organizer', '/certificate', '/events/*/staff'];

// Trang công khai, không phụ thuộc dữ liệu, luôn có trong sitemap.
const STATIC_PATHS = ['/', '/events', '/marketplace', '/lookup', '/chinh-sach-rieng-tu', '/nguon-anh'];

function httpUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.origin + url.pathname.replace(/\/+$/, '') : null;
  } catch { return null; }
}

// URL gốc của web. NEXT_PUBLIC_SITE_URL nếu có đặt (ví dụ khi gắn tên miền riêng); không thì tên miền production
// mà Vercel tự cấp qua biến hệ thống VERCEL_PROJECT_PRODUCTION_URL; chạy ở máy thì là localhost:3000.
export function siteUrl(env = process.env) {
  return httpUrl(env.NEXT_PUBLIC_SITE_URL)
    || (env.VERCEL_PROJECT_PRODUCTION_URL && httpUrl('https://' + env.VERCEL_PROJECT_PRODUCTION_URL))
    || LOCAL_SITE;
}

// Mô tả trang giải cho Google và khi chia sẻ link. Event không có trường mô tả, nên ghép từ tên, ngày, nơi và cự ly;
// tối đa 160 ký tự, phần dài hơn Google cũng cắt.
export function eventDescription(event) {
  const when = event.dateInfo?.raceDate ? ` ngày ${formatDate(event.dateInfo.raceDate)}` : '';
  const where = event.location?.city ? ` tại ${event.location.city}` : '';
  const codes = (event.categories ?? []).map(category => category.code || category).filter(code => typeof code === 'string' && code);
  const distances = codes.length ? ` Cự ly ${codes.join(', ')}.` : '';
  const text = `${event.name}${when}${where}.${distances} Xem thông tin, đăng ký và nhận BIB trên RunFurther.`;
  return text.length <= 160 ? text : text.slice(0, 159).trimEnd() + '…';
}

// Ảnh hiện khi chia sẻ link (og:image). Ảnh bìa tải lên được lưu trong API (/api/media/images/…), nên ghép với
// gốc của API chứ không phải của web; cùng cách EventPhoto hiện ảnh.
export function shareImageUrl(value, apiBase) {
  if (!value) return null;
  return value.startsWith('/api/media/images/') ? apiBase.replace(/\/api\/?$/, '') + value : value;
}

// Mục của sitemap.xml: trang tĩnh cộng trang từng giải công khai. Giải thiếu slug thì bỏ qua.
export function sitemapEntries(base, events) {
  const page = (path, changeFrequency, priority) => ({ url: base + path, changeFrequency, priority });
  return [
    ...STATIC_PATHS.map(path => page(path, path === '/' || path === '/events' ? 'daily' : 'monthly', path === '/' ? 1 : 0.6)),
    ...events.filter(event => event.slug).map(event => page(`/events/${encodeURIComponent(event.slug)}`, 'weekly', 0.8)),
  ];
}
