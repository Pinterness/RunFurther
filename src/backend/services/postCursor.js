// Cursor của bảng tin bài đăng (P20). Bài mới luôn chèn lên đầu, nên phân trang theo số trang sẽ lặp hoặc sót bài;
// cursor ghi vị trí (createdAt, _id) của bài cuối trang trước và trang sau lấy các bài đứng sau vị trí đó theo đúng
// thứ tự của index { createdAt: -1, _id: -1 }. _id phá hòa khi hai bài cùng mili giây.
const mongoose = require('mongoose');
const { httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

const MAX_LENGTH = 200;
const OBJECT_ID = /^[0-9a-f]{24}$/i;
const invalid = () => httpError(400, 'Trang tiếp theo không hợp lệ. Bạn tải lại bảng tin nhé.', errorCodes.POST_INVALID);

/**
 * @param {{ createdAt: Date, _id: unknown }} post Bài cuối của trang hiện tại.
 * @returns {string} Chuỗi base64url gửi cho client.
 */
function encodeCursor(post) {
  return Buffer.from(JSON.stringify({ t: new Date(post.createdAt).toISOString(), id: String(post._id) })).toString('base64url');
}

/**
 * Đọc cursor client gửi lên. Không có cursor là trang đầu.
 * @param {unknown} raw Giá trị query `cursor`.
 * @returns {{ createdAt: Date, id: mongoose.Types.ObjectId } | null}
 */
function decodeCursor(raw) {
  if (raw === undefined) return null;
  if (typeof raw !== 'string' || !raw || raw.length > MAX_LENGTH) throw invalid();
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalid();
  const createdAt = typeof parsed.t === 'string' ? new Date(parsed.t) : null;
  if (!createdAt || Number.isNaN(createdAt.getTime())) throw invalid();
  if (typeof parsed.id !== 'string' || !OBJECT_ID.test(parsed.id)) throw invalid();
  return { createdAt, id: new mongoose.Types.ObjectId(parsed.id) };
}

/**
 * Điều kiện "đứng sau cursor" theo thứ tự mới nhất trước.
 * @param {{ createdAt: Date, id: unknown } | null} cursor
 * @returns {object} Bộ lọc MongoDB; rỗng khi là trang đầu.
 */
function cursorFilter(cursor) {
  if (!cursor) return {};
  return { $or: [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor.id } }] };
}

/**
 * Điều kiện "đứng sau cursor" theo thứ tự cũ nhất trước (bình luận, P27).
 * @param {{ createdAt: Date, id: unknown } | null} cursor
 * @returns {object} Bộ lọc MongoDB; rỗng khi là trang đầu.
 */
function cursorFilterAfter(cursor) {
  if (!cursor) return {};
  return { $or: [{ createdAt: { $gt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $gt: cursor.id } }] };
}

module.exports = { encodeCursor, decodeCursor, cursorFilter, cursorFilterAfter };
