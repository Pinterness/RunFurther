// SEO (src/lib/seo.js, P22 task 5): URL gốc của web cho metadataBase, sitemap và robots; mô tả trang giải;
// danh sách URL trong sitemap; các đường dẫn riêng tư chặn bot.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRIVATE_PATHS, eventDescription, shareImageUrl, siteUrl, sitemapEntries } from '../src/lib/seo.js';

describe('siteUrl', () => {
  it('ưu tiên NEXT_PUBLIC_SITE_URL, bỏ dấu / ở cuối', () => {
    assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: 'https://runfurther.vn/', VERCEL_PROJECT_PRODUCTION_URL: 'x.vercel.app' }), 'https://runfurther.vn');
  });

  it('không đặt biến riêng thì dùng tên miền production Vercel tự cấp', () => {
    assert.equal(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: 'run-further.vercel.app' }), 'https://run-further.vercel.app');
  });

  it('chạy ở máy thì là localhost:3000', () => {
    assert.equal(siteUrl({}), 'http://localhost:3000');
  });

  it('giá trị không phải URL http(s) thì bỏ qua, không làm hỏng build', () => {
    assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: 'javascript:alert(1)' }), 'http://localhost:3000');
    assert.equal(siteUrl({ NEXT_PUBLIC_SITE_URL: 'khong phai url' }), 'http://localhost:3000');
  });
});

describe('eventDescription', () => {
  const event = { name: 'Giải Chạy Đêm Phố Cổ Hội An', dateInfo: { raceDate: '2026-11-14T17:30:00Z' }, location: { city: 'Hội An' }, categories: [{ code: '5K' }, { code: '21K' }] };

  it('ghép tên giải, ngày theo giờ Việt Nam, thành phố và cự ly', () => {
    assert.equal(eventDescription(event), 'Giải Chạy Đêm Phố Cổ Hội An ngày 15/11/2026 tại Hội An. Cự ly 5K, 21K. Xem thông tin, đăng ký và nhận BIB trên RunFurther.');
  });

  it('thiếu ngày, nơi hay cự ly thì bỏ phần đó', () => {
    assert.equal(eventDescription({ name: 'Giải Mới' }), 'Giải Mới. Xem thông tin, đăng ký và nhận BIB trên RunFurther.');
  });

  it('không dài quá 160 ký tự', () => {
    const long = eventDescription({ ...event, name: 'Giải '.repeat(60), categories: Array.from({ length: 20 }, (_, i) => ({ code: `${i}K` })) });
    assert.ok(long.length <= 160, String(long.length));
    assert.ok(long.endsWith('…'));
  });
});

describe('shareImageUrl', () => {
  it('ảnh lưu trong API (/api/media/images/…) trỏ về máy chủ API, không phải web', () => {
    assert.equal(shareImageUrl('/api/media/images/abc', 'https://runfurther.onrender.com/api'), 'https://runfurther.onrender.com/api/media/images/abc');
  });

  it('ảnh tĩnh của web hoặc URL đầy đủ thì giữ nguyên; không có ảnh thì null', () => {
    assert.equal(shareImageUrl('/assets/figma/event-trail.png', 'https://api.test/api'), '/assets/figma/event-trail.png');
    assert.equal(shareImageUrl('https://cdn.test/a.jpg', 'https://api.test/api'), 'https://cdn.test/a.jpg');
    assert.equal(shareImageUrl('', 'https://api.test/api'), null);
  });
});

describe('sitemapEntries', () => {
  it('trang tĩnh công khai cộng trang từng giải, không có trang riêng tư', () => {
    const urls = sitemapEntries('https://runfurther.vn', [{ slug: 'hoi-an-night' }, { slug: 'giải có dấu' }, { name: 'thiếu slug' }]).map(entry => entry.url);
    assert.ok(urls.includes('https://runfurther.vn/'));
    assert.ok(urls.includes('https://runfurther.vn/events'));
    assert.ok(urls.includes('https://runfurther.vn/events/hoi-an-night'));
    assert.ok(urls.includes('https://runfurther.vn/events/gi%E1%BA%A3i%20c%C3%B3%20d%E1%BA%A5u'));
    assert.equal(urls.filter(url => url.includes('/events/')).length, 2);
    for (const path of PRIVATE_PATHS) assert.ok(!urls.some(url => url.startsWith('https://runfurther.vn' + path)), path);
  });

  it('API lỗi (không có giải) vẫn trả trang tĩnh', () => {
    assert.ok(sitemapEntries('https://runfurther.vn', []).length > 0);
  });
});

describe('PRIVATE_PATHS', () => {
  it('chặn đúng các khu vực cần đăng nhập', () => {
    for (const path of ['/admin', '/account', '/messages', '/organizer', '/certificate']) assert.ok(PRIVATE_PATHS.includes(path), path);
  });
});
