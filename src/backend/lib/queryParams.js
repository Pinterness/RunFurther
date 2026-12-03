const mongoose = require('mongoose');
const errorCodes = require('./errorCodes');
const { httpError } = require('./errors');

// Express 4 đọc ?categoryId[$ne]=x thành { $ne: 'x' } và ?a=1&a=2 thành mảng. Tham số query đưa vào bộ lọc Mongo
// vì vậy phải là đúng một chuỗi, đúng dạng; không có (hoặc rỗng) thì bỏ qua bộ lọc đó.

/**
 * Đọc một id MongoDB từ query.
 * @param {unknown} value Giá trị lấy từ req.query.
 * @param {string} label Tên tham số, dùng trong câu báo lỗi.
 * @returns {string|undefined} Chuỗi 24 ký tự hex, hoặc undefined khi không lọc.
 */
function optionalObjectId(value, label) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value) || !mongoose.isObjectIdOrHexString(value)) {
    throw httpError(400, `${label} không hợp lệ.`, errorCodes.INVALID_QUERY);
  }
  return value;
}

/**
 * Đọc một giá trị trong danh sách cho phép từ query.
 * @param {unknown} value Giá trị lấy từ req.query.
 * @param {readonly string[]} allowed Các giá trị được nhận.
 * @param {string} label Tên tham số, dùng trong câu báo lỗi.
 * @returns {string|undefined} Giá trị hợp lệ, hoặc undefined khi không lọc.
 */
function optionalEnum(value, allowed, label) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw httpError(400, `${label} không hợp lệ.`, errorCodes.INVALID_QUERY);
  }
  return value;
}

module.exports = { optionalObjectId, optionalEnum };
