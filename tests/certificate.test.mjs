// Khi nào một vé có chứng nhận hoàn thành (src/lib/certificate.js, P22 task 4). Thẻ vé ở /account và trang
// /certificate/[registrationId] cùng dùng luật này; luật khớp với cách backend đếm thành tích (getMyAchievements):
// vé còn hiệu lực và chip time đúng dạng giờ:phút:giây.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { certificateHref, certificateState } from '../src/lib/certificate.js';

const ticket = (status, chipTime, eventStatus = 'COMPLETED') => ({
  _id: '64b0000000000000000000aa', status, eventId: { status: eventStatus }, ...(chipTime === undefined ? {} : { finishResult: { chipTime } }),
});

describe('certificateState', () => {
  it('vé còn hiệu lực có chip time hợp lệ thì có chứng nhận', () => {
    for (const status of ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED']) assert.equal(certificateState(ticket(status, '1:50:10')), 'READY', status);
    assert.equal(certificateState(ticket('CONFIRMED', '12:05:09')), 'READY');
  });

  it('chưa có kết quả hoặc chip time sai dạng thì NO_RESULT', () => {
    assert.equal(certificateState(ticket('CONFIRMED')), 'NO_RESULT');
    assert.equal(certificateState(ticket('CONFIRMED', '')), 'NO_RESULT');
    assert.equal(certificateState(ticket('CONFIRMED', '25:30')), 'NO_RESULT');
    assert.equal(certificateState(ticket('CONFIRMED', '1:75:00')), 'NO_RESULT');
  });

  it('vé đã hủy, đang hoặc đã chuyển nhượng, hay giải đã hủy thì UNAVAILABLE dù có chip time', () => {
    for (const status of ['CANCELLED', 'PENDING_TRANSFER', 'TRANSFERRED']) assert.equal(certificateState(ticket(status, '1:50:10')), 'UNAVAILABLE', status);
    assert.equal(certificateState(ticket('CONFIRMED', '1:50:10', 'CANCELLED')), 'UNAVAILABLE');
  });

  // P25: ban tổ chức đã chốt DNF (bỏ cuộc) hay DNS (không xuất phát) thì không còn "chờ kết quả" nữa.
  it('kết quả DNF hoặc DNS thì DID_NOT_FINISH, không phải NO_RESULT', () => {
    for (const status of ['DNF', 'DNS']) {
      assert.equal(certificateState({ ...ticket('CONFIRMED'), finishResult: { status } }), 'DID_NOT_FINISH', status);
    }
    // Vé đã hủy vẫn là UNAVAILABLE dù từng bị ghi DNF.
    assert.equal(certificateState({ ...ticket('CANCELLED'), finishResult: { status: 'DNF' } }), 'UNAVAILABLE');
  });

  it('kết quả FINISHED có chip time thì vẫn READY', () => {
    assert.equal(certificateState({ ...ticket('CONFIRMED'), finishResult: { status: 'FINISHED', chipTime: '1:50:10' } }), 'READY');
  });

  it('không có vé thì UNAVAILABLE', () => {
    assert.equal(certificateState(null), 'UNAVAILABLE');
  });
});

describe('certificateHref', () => {
  it('đường dẫn tới trang chứng nhận của vé', () => {
    assert.equal(certificateHref(ticket('CONFIRMED', '1:50:10')), '/certificate/64b0000000000000000000aa');
  });
});
