// Cursor của bảng tin bài đăng (P20, task 2): mã hóa vị trí (createdAt, _id) của bài cuối trang thành một chuỗi gửi
// cho client, rồi giải mã lại ở trang sau. Cursor hỏng hay bị sửa tay phải trả 400, không được thành truy vấn lạ.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { encodeCursor, decodeCursor, cursorFilter } = require('../../src/backend/services/postCursor');

const at = new Date('2026-11-30T03:04:05.678Z');
const id = new mongoose.Types.ObjectId();

test('mã hóa rồi giải mã cho lại đúng thời điểm và id của bài', () => {
  const decoded = decodeCursor(encodeCursor({ createdAt: at, _id: id }));
  assert.equal(decoded.createdAt.toISOString(), at.toISOString());
  assert.equal(String(decoded.id), String(id));
});

test('không có cursor thì là trang đầu', () => {
  assert.equal(decodeCursor(undefined), null);
});

test('cursor hỏng hay bị sửa tay đều trả 400 POST_INVALID', () => {
  const b64 = value => Buffer.from(value).toString('base64url');
  const broken = [
    123,
    ['a'],
    '',
    'x'.repeat(201),
    '!!!không-phải-base64!!!',
    b64('không phải json'),
    b64(JSON.stringify({ t: 'hôm qua', id: String(id) })),
    b64(JSON.stringify({ t: at.toISOString(), id: 'abc' })),
    b64(JSON.stringify({ t: at.toISOString(), id: { $gt: '' } })),
    b64(JSON.stringify([at.toISOString(), String(id)])),
  ];
  for (const raw of broken) {
    assert.throws(() => decodeCursor(raw), error => error.statusCode === 400 && error.code === 'POST_INVALID', String(raw));
  }
});

test('bộ lọc lấy bài cũ hơn cursor, bài cùng mili giây thì so tiếp theo _id', () => {
  const filter = cursorFilter({ createdAt: at, id });
  assert.deepEqual(filter, { $or: [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: id } }] });
  assert.deepEqual(cursorFilter(null), {});
});
