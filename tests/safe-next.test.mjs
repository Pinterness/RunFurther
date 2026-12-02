// Đường dẫn quay lại sau khi đăng nhập (?next=, src/lib/safeNext.js): chỉ được ở lại trong site. Chuyên gia bảo mật
// P22 tìm ra chuỗi /a/..//evil.com qua được bộ lọc cũ, vì bộ lọc kiểm chuỗi gốc còn kết quả lại lấy sau khi chuẩn hóa
// (bỏ "..") thành //evil.com, tức một trang ngoài.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { safeNextPath } from '../src/lib/safeNext.js';

const ORIGIN = 'https://run-further.vercel.app';
const next = value => safeNextPath(value, ORIGIN, '/account');

describe('safeNextPath', () => {
  it('giữ đường dẫn trong site, kể cả query và #tab', () => {
    assert.equal(next('/events/giai-a/register?booking=64b000000000000000000001'), '/events/giai-a/register?booking=64b000000000000000000001');
    assert.equal(next('/account#community'), '/account#community');
  });

  it('chặn URL ra ngoài viết thẳng', () => {
    for (const value of ['//evil.com', 'https://evil.com', '/\\evil.com', 'evil.com', '', null, undefined]) assert.equal(next(value), '/account', String(value));
  });

  it('chặn đường dẫn mà sau khi chuẩn hóa thành //trang-ngoài', () => {
    for (const value of ['/a/..//evil.com', '/%2e%2e//evil.com', '/events/..//evil.com/register', '/./..//evil.com']) assert.equal(next(value), '/account', value);
  });
});
