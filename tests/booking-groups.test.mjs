// Chia đơn đặt vé của "Vé của tôi" (/account) thành nhóm (src/lib/bookingGroups.js, P22 task 2).
// Đơn đã thanh toán đã thành vé nên không nằm ở đây; đơn giữ chỗ còn hạn thì tiếp tục thanh toán được;
// đơn hết hạn hoặc đã hủy thì đặt lại từ đầu.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { groupBookings, resumeHref, rebookHref } from '../src/lib/bookingGroups.js';

const now = new Date('2026-12-01T05:00:00Z');
const minutes = value => new Date(now.getTime() + value * 60000).toISOString();
const race = { name: 'Giải Sông Hàn', slug: 'giai-song-han' };
const booking = (id, status, expiresAt, extra = {}) => ({ _id: id, status, expiresAt, eventId: race, ...extra });

describe('groupBookings', () => {
  it('đơn HOLD còn hạn vào nhóm giữ chỗ, kèm số phút còn lại làm tròn lên', () => {
    const { holding, closed } = groupBookings([booking('a', 'HOLD', minutes(4.2))], now);
    assert.deepEqual(holding.map(item => [item.booking._id, item.minutesLeft]), [['a', 5]]);
    assert.equal(closed.length, 0);
  });

  it('đơn HOLD đã quá giờ nhưng server chưa kịp đổi trạng thái thì vào nhóm hết hạn', () => {
    const { holding, closed } = groupBookings([booking('b', 'HOLD', minutes(-1))], now);
    assert.equal(holding.length, 0);
    assert.deepEqual(closed.map(item => [item.booking._id, item.reason]), [['b', 'EXPIRED']]);
  });

  it('EXPIRED và CANCELLED vào nhóm hết hạn / đã hủy với đúng lý do; PAID bị bỏ qua vì đã thành vé', () => {
    const { holding, closed } = groupBookings([
      booking('c', 'EXPIRED', minutes(-30)), booking('d', 'CANCELLED', minutes(5)), booking('e', 'PAID', minutes(-60)),
    ], now);
    assert.equal(holding.length, 0);
    assert.deepEqual(closed.map(item => [item.booking._id, item.reason]), [['c', 'EXPIRED'], ['d', 'CANCELLED']]);
  });

  it('đơn HOLD không có expiresAt vẫn là giữ chỗ nhưng không đoán số phút', () => {
    const { holding } = groupBookings([booking('f', 'HOLD', undefined)], now);
    assert.deepEqual(holding.map(item => [item.booking._id, item.minutesLeft]), [['f', null]]);
  });

  it('danh sách rỗng hoặc chưa tải thì trả hai nhóm rỗng', () => {
    assert.deepEqual(groupBookings(undefined, now), { holding: [], closed: [] });
  });
});

describe('đường dẫn của nút', () => {
  it('"Tiếp tục thanh toán" mở đúng đơn trên màn đặt vé của giải', () => {
    assert.equal(resumeHref(booking('663f1c2b9a1d4e0012345678', 'HOLD', minutes(5))), '/events/giai-song-han/register?booking=663f1c2b9a1d4e0012345678');
  });

  it('"Đặt lại" mở màn đặt vé mới của giải', () => {
    assert.equal(rebookHref(booking('x', 'EXPIRED', minutes(-5))), '/events/giai-song-han/register');
  });

  it('giải đã bị xóa (không có slug) thì không có nút', () => {
    assert.equal(resumeHref(booking('x', 'HOLD', minutes(5), { eventId: null })), null);
    assert.equal(rebookHref(booking('x', 'EXPIRED', minutes(-5), { eventId: { name: 'Giải cũ' } })), null);
  });

  it('slug lạ được mã hóa để không thành đường dẫn khác', () => {
    assert.equal(rebookHref(booking('x', 'EXPIRED', minutes(-5), { eventId: { slug: '../admin' } })), '/events/..%2Fadmin/register');
  });
});
