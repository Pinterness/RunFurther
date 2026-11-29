// Giai đoạn đăng ký của một giải (src/lib/eventPhase.js): nhãn trên thẻ giải, nút đăng ký trên trang giải và màn
// đăng ký đều dựa vào đây, nên phải cùng luật với backend lúc giữ chỗ (REGISTRATION_OPEN và start <= now < end).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registrationPhase, staleStatusNote } from '../src/lib/eventPhase.js';

const now = new Date('2026-11-29T05:00:00Z');
const day = 24 * 3600 * 1000;
const at = offsetDays => new Date(now.getTime() + offsetDays * day).toISOString();
const event = (status, { start = -10, end = 10, race = 20 } = {}) => ({
  status, dateInfo: { registrationStart: at(start), registrationEnd: at(end), raceDate: at(race) },
});
const phase = (...args) => registrationPhase(event(...args), now);

describe('registrationPhase', () => {
  it('mở đăng ký chỉ khi trạng thái mở và đang trong khung giờ', () => {
    assert.deepEqual(phase('REGISTRATION_OPEN'), { key: 'open', label: 'Đang mở đăng ký', open: true });
  });

  it('trạng thái vẫn mở nhưng đã quá hạn đăng ký thì là đã đóng (giải Cần Thơ trên production 29-11)', () => {
    assert.equal(phase('REGISTRATION_OPEN', { start: -60, end: -29, race: 10 }).key, 'closed');
    assert.equal(phase('REGISTRATION_OPEN', { end: 0 }).key, 'closed', 'đúng mốc đóng là đã đóng, như backend (end > now)');
  });

  it('trạng thái mở nhưng chưa tới giờ mở thì là sắp mở', () => {
    assert.equal(phase('REGISTRATION_OPEN', { start: 2 }).key, 'upcoming');
    assert.equal(phase('PUBLISHED', { start: 2 }).key, 'upcoming');
  });

  it('PUBLISHED mà mốc mở đã qua hay không có thì không gọi là sắp mở (trang không in một giờ mở đã qua)', () => {
    assert.deepEqual(phase('PUBLISHED'), { key: 'unavailable', label: 'Chưa mở đăng ký', open: false });
    assert.equal(registrationPhase({ status: 'PUBLISHED', dateInfo: { raceDate: at(20) } }, now).key, 'unavailable');
  });

  it('thiếu ngày mở hay ngày đóng thì không cho đăng ký, như backend', () => {
    assert.equal(registrationPhase({ status: 'REGISTRATION_OPEN', dateInfo: { raceDate: at(20) } }, now).open, false);
    assert.equal(registrationPhase({ status: 'REGISTRATION_OPEN' }, now).open, false);
  });

  it('đã đóng, đã diễn ra, đã hủy, bản nháp đều không cho đăng ký', () => {
    assert.equal(phase('REGISTRATION_CLOSED').key, 'closed');
    assert.equal(phase('COMPLETED').key, 'finished');
    assert.equal(phase('REGISTRATION_OPEN', { start: -30, end: -2, race: -1 }).key, 'finished', 'ngày chạy đã qua');
    assert.equal(phase('CANCELLED').key, 'cancelled');
    assert.equal(phase('CANCELLED').label, 'Giải đã hủy');
    assert.equal(phase('DRAFT').open, false);
    for (const status of ['REGISTRATION_CLOSED', 'COMPLETED', 'CANCELLED', 'DRAFT', 'PUBLISHED']) assert.equal(phase(status).open, false, status);
  });

  it('giải đã hủy luôn hiện là đã hủy, kể cả khi ngày chạy đã qua', () => {
    assert.equal(phase('CANCELLED', { race: -5 }).key, 'cancelled');
  });
});

describe('staleStatusNote', () => {
  const note = (...args) => staleStatusNote(event(...args), now);
  it('nhắc chủ giải khi trạng thái vẫn mở mà đã quá hạn, chưa tới giờ mở, hay ngày chạy đã qua', () => {
    assert.match(note('REGISTRATION_OPEN', { start: -60, end: -29, race: 10 }), /quá hạn đăng ký/);
    assert.match(note('REGISTRATION_OPEN', { start: 2 }), /Chưa tới giờ mở/);
    assert.match(note('REGISTRATION_CLOSED', { start: -30, end: -5, race: -1 }), /Ngày chạy đã qua/);
  });
  it('trạng thái khớp ngày thật thì không nhắc gì', () => {
    for (const args of [['REGISTRATION_OPEN'], ['REGISTRATION_CLOSED'], ['COMPLETED', { race: -1 }], ['CANCELLED'], ['DRAFT'], ['PUBLISHED', { start: 2 }]]) {
      assert.equal(note(...args), '', JSON.stringify(args));
    }
  });
});

describe('staleStatusNote với giải chưa mở', () => {
  it('đã tới giờ mở mà giải vẫn PUBLISHED thì nhắc chủ giải mở đăng ký', () => {
    assert.match(staleStatusNote(event('PUBLISHED'), now), /Đã tới giờ mở đăng ký/);
    assert.equal(staleStatusNote(event('PUBLISHED', { start: 2 }), now), '');
  });
});
