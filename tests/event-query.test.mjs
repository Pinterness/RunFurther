// P31 · Đọc URL trang /events về dạng chuẩn (src/lib/eventQuery.js): link cũ, tham số lạ, nhãn dải "Đang lọc".
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEventQuery, activeFilters, withoutFilter, monthOptions, eventsHref } from '../src/lib/eventQuery.js';
import { distanceGroupOf } from '../src/lib/eventFilterOptions.cjs';

describe('normalizeEventQuery', () => {
  it('URL chuẩn giữ nguyên, không chuyển hướng', () => {
    assert.deepEqual(normalizeEventQuery({ distance: 'half', city: 'Hà Nội', page: '2' }), { query: { distance: 'half', city: 'Hà Nội', page: '2' }, redirect: null });
  });

  it('link cũ từ trang chủ ?distance=21 chuyển sang nhóm Half', () => {
    assert.deepEqual(normalizeEventQuery({ distance: '21' }), { query: { distance: 'half' }, redirect: '/events?distance=half' });
    assert.equal(normalizeEventQuery({ range: 'exact:42' }).redirect, '/events?distance=full');
  });

  it('?range cũ giữ đúng khoảng số cũ (ultra là từ 50 km)', () => {
    assert.equal(normalizeEventQuery({ range: 'ultra' }).redirect, '/events?distanceMin=50');
    assert.equal(normalizeEventQuery({ range: 'medium' }).redirect, '/events?distanceMin=10&distanceMax=21');
  });

  it('hai kiểu lọc cự ly mâu thuẫn thì giữ nhóm cự ly, bỏ khoảng số', () => {
    assert.equal(normalizeEventQuery({ distance: '5k', distanceMin: '42' }).redirect, '/events?distance=5k');
  });

  it('soát chuyên gia: khoảng km ngược, tham số rỗng (form không JavaScript), năm trước 1900 đều được gỡ', () => {
    assert.equal(normalizeEventQuery({ distanceMin: '10', distanceMax: '5' }).redirect, '/events');
    assert.equal(normalizeEventQuery({ distanceMin: '10', distanceMax: '10' }).redirect, '/events');
    assert.equal(normalizeEventQuery({ search: '', distance: '10k', phase: '', sort: '' }).redirect, '/events?distance=10k');
    assert.equal(normalizeEventQuery({ month: '0099-05' }).redirect, '/events');
  });

  it('giá trị lạ, tham số lặp, trang 1 và sort=relevance không từ khóa bị gỡ', () => {
    assert.equal(normalizeEventQuery({ distance: 'marathon', price: 'cheap', month: '2027-13' }).redirect, '/events');
    assert.equal(normalizeEventQuery({ city: ['Huế', 'Hà Nội'] }).redirect, '/events?city=Hu%E1%BA%BF');
    assert.equal(normalizeEventQuery({ page: '1', sort: 'relevance' }).redirect, '/events');
    assert.equal(normalizeEventQuery({ search: 'hue', sort: 'relevance' }).redirect, null);
  });
});

describe('activeFilters và withoutFilter', () => {
  it('nhãn dải "Đang lọc" theo đúng thứ tự', () => {
    const query = { search: 'đêm', distance: 'half', city: 'Hà Nội', month: '2027-03', price: 'free', phase: 'open', finished: 'include' };
    assert.deepEqual(activeFilters(query).map(item => item.label), ['“đêm”', '21K Half', 'Hà Nội', 'Tháng 3/2027', 'Miễn phí', 'Đang mở đăng ký', 'Gồm giải đã diễn ra']);
    assert.deepEqual(activeFilters({ distanceMin: '50' }).map(item => item.label), ['Từ 50 km']);
  });

  it('bỏ một điều kiện thì về trang 1; bỏ từ khóa thì bỏ luôn sắp xếp phù hợp nhất', () => {
    assert.deepEqual(withoutFilter({ city: 'Huế', distance: 'half', page: '3' }, 'city'), { distance: 'half' });
    assert.deepEqual(withoutFilter({ distanceMin: '10', distanceMax: '21' }, 'range'), {});
    assert.equal(eventsHref(withoutFilter({ search: 'hue', sort: 'relevance' }, 'search')), '/events');
  });
});

describe('monthOptions', () => {
  it('12 tháng tính theo giờ Việt Nam: 23:00 ngày 30-11 UTC đã là tháng 12', () => {
    const months = monthOptions(new Date('2026-11-30T18:00:00Z'));
    assert.equal(months.length, 12);
    assert.deepEqual(months[0], { value: '2026-12', label: 'Tháng 12/2026' });
    assert.equal(months[11].value, '2027-11');
    assert.equal(monthOptions(new Date('2026-11-30T18:00:00Z'), '2026-05')[0].value, '2026-05');
  });
});

describe('Link "Tìm giải … km" ở trang chủ', () => {
  it('4 tab 5, 10, 21, 42 km dẫn tới đúng nhóm cự ly của bộ lọc', () => {
    assert.deepEqual(['5', '10', '21', '42'].map(km => distanceGroupOf(Number(km))), ['5k', '10k', 'half', 'full']);
  });
});
