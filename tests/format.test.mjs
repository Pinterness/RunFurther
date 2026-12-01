// Display formats shared by every screen: one way to show money and dates across the site.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { distanceNote, formatDate, formatDateTime, formatPrice, formatVnd } from '../src/lib/format.js';

// Giả đúng máy chủ Vercel và runner CI (giờ UTC). Đặt ở đây để test cũng đỏ trên máy dev giờ Việt Nam khi code quên
// ghim múi giờ (soát 29-11: trước đó test xanh trên máy UTC+7 dù code sai).
process.env.TZ = 'UTC';

describe('formatVnd', () => {
  it('groups thousands with dots and appends đ without a space, like the existing pages', () => {
    assert.equal(formatVnd(50_000), '50.000đ');
    assert.equal(formatVnd(100_000_000), '100.000.000đ');
    assert.equal(formatVnd(0), '0đ');
  });
});

describe('formatDateTime', () => {
  it('returns an empty string when there is no date', () => {
    assert.equal(formatDateTime(null), '');
    assert.equal(formatDateTime(undefined), '');
  });

  it('formats real dates in Vietnamese', () => {
    assert.match(formatDateTime('2026-10-05T03:04:05Z'), /2026/);
  });

  // Trang server của Next trên Vercel chạy giờ UTC: không ghim múi giờ thì giải chạy 05:00 ngày 17/1 hiện thành
  // 22:00 ngày 16/1 (lỗi thấy trên production 29-11). CI chạy TZ=UTC nên test này giả đúng máy chủ đó.
  it('always shows Vietnam time, whatever the server time zone is', () => {
    // Giờ phút không kèm giây, ngày và tháng đủ hai chữ số như thẻ giải (soát giao diện 30-11).
    assert.equal(formatDateTime('2027-01-16T22:00:00Z'), '05:00 17/01/2027');
  });
});

describe('formatDate', () => {
  it('shows the Vietnam calendar day, not the UTC day', () => {
    assert.equal(formatDate('2027-01-16T22:00:00Z'), '17/01/2027');
    assert.equal(formatDate(null), '');
  });
});

describe('formatPrice', () => {
  it('giá 0 là "Miễn phí", không hiện "0đ" (giải cộng đồng, soát 29-11)', () => {
    assert.equal(formatPrice(0), 'Miễn phí');
    assert.equal(formatPrice(250_000), '250.000đ');
  });
});

describe('distanceNote', () => {
  it('ghi thêm số km sau tên cự ly, số thập phân dùng dấu phẩy kiểu Việt Nam (soát P22)', () => {
    assert.equal(distanceNote('Ultra', 42.195), ' (42,195 km)');
    assert.equal(distanceNote('Half Marathon', 21), ' (21 km)');
  });

  it('tên cự ly đã có số km thì không lặp lại; không có số km thì không ghi gì', () => {
    assert.equal(distanceNote('10 km', 10), '');
    assert.equal(distanceNote('42,195K', 42.195), '');
    assert.equal(distanceNote('Fun run', undefined), '');
    assert.equal(distanceNote('Fun run', 0), '');
  });
});
