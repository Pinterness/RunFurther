import { API_BASE_URL } from '../lib/apiUrl';
import { siteUrl, sitemapEntries } from '../lib/seo';

// /sitemap.xml được tạo lại tối đa mỗi giờ một lần, để bot ghé liên tục cũng không đánh thức API trên Render.
export const revalidate = 3600;

const MAX_PAGES = 5; // 5 trang × 100 giải là đủ xa so với số giải hiện có.

// Danh sách giải công khai. API ngủ (Render Free) hoặc lỗi thì trả những gì đã lấy được: sitemap vẫn có trang tĩnh,
// và build trên Vercel không phải chờ Render thức dậy quá 5 giây mỗi lần gọi.
async function publicEvents() {
  const events = [];
  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const response = await fetch(`${API_BASE_URL}/events?limit=100&finished=include&page=${page}`, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(5000) });
      if (!response.ok) break;
      const data = await response.json();
      events.push(...(data.events ?? []));
      if (page >= (data.pagination?.totalPages ?? 1)) break;
    }
  } catch { /* Giữ phần đã lấy được; lần tạo lại sau một giờ sẽ thử lại. */ }
  return events;
}

export default async function sitemap() {
  return sitemapEntries(siteUrl(), await publicEvents());
}
