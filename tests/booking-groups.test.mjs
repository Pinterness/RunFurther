// Chia đơn đặt vé của "Vé của tôi" (/account) thành nhóm (src/lib/bookingGroups.js, P22 task 2).
// Đơn đã thanh toán đã thành vé nên không nằm ở đây; đơn giữ chỗ còn hạn thì tiếp tục thanh toán được;
// đơn hết hạn hoặc đã hủy thì đặt lại từ đầu. Dữ liệu đối soát (GET /wallet/payments) cho biết đơn nào người dùng
// đã bấm "Tôi đã chuyển khoản", đơn nào bị chủ giải từ chối.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { groupBookings, paymentReviewOf, resumeHref, rebookHref } from '../src/lib/bookingGroups.js';

const now = new Date('2026-12-01T05:00:00Z');
const minutes = value => new Date(now.getTime() + value * 60000).toISOString();
const race = { name: 'Giải Sông Hàn', slug: 'giai-song-han' };
// Đơn tạo 2 phút trước giờ "now".
const booking = (id, status, expiresAt, extra = {}) => ({ _id: id, status, expiresAt, createdAt: minutes(-2), eventId: race, ...extra });
// Yêu cầu đối soát. Giải có SePay tạo sẵn yêu cầu PENDING ngay lúc giữ chỗ (createdAt = lúc tạo đơn, chưa cập nhật);
// người dùng bấm "Tôi đã chuyển khoản" thì yêu cầu được cập nhật (updatedAt > createdAt). Giải chuyển khoản thủ công
// chỉ tạo yêu cầu lúc người dùng bấm nút, tức vài giây trở lên sau khi tạo đơn.
const payment = (bookingId, status, { reviewNote = '', createdAt = minutes(-2), updatedAt = createdAt } = {}) => ({ kind: 'BOOKING', status, reviewNote, bookingId: { _id: bookingId }, createdAt, updatedAt });
const autoCreated = id => payment(id, 'PENDING');
const autoSubmitted = id => payment(id, 'PENDING', { updatedAt: minutes(-1) });
const manualSubmitted = id => payment(id, 'PENDING', { createdAt: minutes(-1) });

describe('groupBookings', () => {
  it('đơn HOLD còn hạn vào nhóm giữ chỗ, kèm số phút còn lại làm tròn lên', () => {
    const { holding, closed } = groupBookings([booking('a', 'HOLD', minutes(4.2))], now);
    assert.deepEqual(holding.map(item => [item.booking._id, item.minutesLeft, item.review]), [['a', 5, null]]);
    assert.equal(closed.length, 0);
  });

  it('đơn HOLD đã quá giờ nhưng server chưa kịp đổi trạng thái thì vào nhóm hết hạn', () => {
    const { holding, closed } = groupBookings([booking('b', 'HOLD', minutes(-1))], now);
    assert.equal(holding.length, 0);
    assert.deepEqual(closed.map(item => [item.booking._id, item.reason]), [['b', 'EXPIRED']]);
  });

  it('EXPIRED và CANCELLED vào nhóm đã đóng với đúng lý do; PAID bị bỏ qua vì đã thành vé', () => {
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

describe('đối soát chuyển khoản (GET /wallet/payments)', () => {
  it('giải có SePay: yêu cầu PENDING tạo sẵn lúc giữ chỗ chưa phải là "đã gửi", vẫn tiếp tục thanh toán được', () => {
    const { holding } = groupBookings([booking('a', 'HOLD', minutes(5))], now, [autoCreated('a')]);
    assert.deepEqual(holding.map(item => [item.booking._id, item.review]), [['a', null]]);
  });

  it('người dùng đã bấm "Tôi đã chuyển khoản" (SePay hay thủ công) thì đánh dấu đang chờ đối soát', () => {
    const { holding } = groupBookings([booking('a', 'HOLD', minutes(5)), booking('b', 'HOLD', minutes(5))], now, [autoSubmitted('a'), manualSubmitted('b')]);
    assert.deepEqual(holding.map(item => [item.booking._id, item.review]), [['a', 'PENDING'], ['b', 'PENDING']]);
  });

  it('đã gửi đối soát mà hết giờ giữ chỗ thì lý do riêng, không phải "hết giờ" thường (không mời đặt lại)', () => {
    const { closed } = groupBookings([booking('c', 'EXPIRED', minutes(-5)), booking('d', 'HOLD', minutes(-1)), booking('e', 'EXPIRED', minutes(-5))], now, [autoSubmitted('c'), manualSubmitted('d'), autoCreated('e')]);
    assert.deepEqual(closed.map(item => [item.booking._id, item.reason]), [['c', 'EXPIRED_IN_REVIEW'], ['d', 'EXPIRED_IN_REVIEW'], ['e', 'EXPIRED']]);
  });

  it('bị từ chối mà đơn còn hạn thì vẫn ở nhóm giữ chỗ (còn trả bằng ví được), kèm lý do', () => {
    const { holding, closed } = groupBookings([booking('f', 'HOLD', minutes(5))], now, [payment('f', 'REJECTED', { reviewNote: 'Không thấy tiền về tài khoản' })]);
    assert.equal(closed.length, 0);
    assert.deepEqual(holding.map(item => [item.booking._id, item.review, item.note]), [['f', 'REJECTED', 'Không thấy tiền về tài khoản']]);
  });

  it('bị từ chối và đơn đã hết hạn thì sang nhóm đã đóng, lý do REJECTED kèm ghi chú', () => {
    const { closed } = groupBookings([booking('g', 'EXPIRED', minutes(-5)), booking('h', 'HOLD', minutes(-1))], now, [payment('g', 'REJECTED', { reviewNote: 'Sai số tiền' }), payment('h', 'REJECTED')]);
    assert.deepEqual(closed.map(item => [item.booking._id, item.reason, item.note]), [['g', 'REJECTED', 'Sai số tiền'], ['h', 'REJECTED', '']]);
  });

  it('yêu cầu nạp ví và yêu cầu của đơn khác không ảnh hưởng', () => {
    const { holding } = groupBookings([booking('i', 'HOLD', minutes(5))], now, [{ kind: 'TOPUP', status: 'REJECTED' }, payment('khac', 'REJECTED')]);
    assert.deepEqual(holding.map(item => [item.booking._id, item.review]), [['i', null]]);
  });
});

describe('paymentReviewOf', () => {
  it('lấy yêu cầu mới nhất của đúng đơn; bookingId dạng chuỗi cũng đọc được', () => {
    const list = [payment('e', 'REJECTED', { reviewNote: 'mới' }), autoSubmitted('e'), { ...manualSubmitted('x'), bookingId: 'f' }];
    assert.deepEqual(paymentReviewOf(list, booking('e', 'HOLD', minutes(5))), { status: 'REJECTED', note: 'mới', submitted: false });
    assert.deepEqual(paymentReviewOf(list, booking('f', 'HOLD', minutes(5))), { status: 'PENDING', note: '', submitted: true });
    assert.equal(paymentReviewOf(list, booking('g', 'HOLD', minutes(5))), null);
    assert.equal(paymentReviewOf(undefined, booking('g', 'HOLD', minutes(5))), null);
  });

  it('thiếu mốc thời gian thì coi là đã gửi, để thà khóa nút còn hơn cho trả hai lần', () => {
    const review = paymentReviewOf([{ kind: 'BOOKING', status: 'PENDING', bookingId: 'k' }], { _id: 'k' });
    assert.equal(review.submitted, true);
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

describe('groupBookings · vé đã trả rồi hủy (P24)', () => {
  it('đơn đã hoàn tiền không hiện ở nhóm hết hạn, vì vé đã hủy hiện ở thẻ vé kèm số tiền hoàn', () => {
    const { holding, closed } = groupBookings([booking('r', 'CANCELLED', minutes(-60), { refunded: true }), booking('c', 'CANCELLED', minutes(-60))], now);
    assert.equal(holding.length, 0);
    assert.deepEqual(closed.map(item => item.booking._id), ['c']);
  });
});
