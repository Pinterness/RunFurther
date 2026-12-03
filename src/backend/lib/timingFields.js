const { assert } = require('./errors');
const { UUID } = require('./raceOpsFields');

function invalid(condition, message) { assert(condition, 400, message, 'RACE_OPS_INVALID'); }
function objectId(value, name = 'Mã') {
  invalid(typeof value === 'string' && /^[a-f\d]{24}$/i.test(value), name + ' phải là ObjectId hợp lệ.');
  return value.toLowerCase();
}
function clientId(value) {
  invalid(typeof value === 'string' && UUID.test(value.trim()), 'Mã gửi lại phải là UUID hợp lệ.');
  return value.trim().toLowerCase();
}
function wave(value) {
  invalid(typeof value === 'string' && value.trim().length <= 30, 'Đợt xuất phát phải là chuỗi tối đa 30 ký tự.');
  return value.trim();
}
function utcDate(value) {
  invalid(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value)), 'Thời gian phải là ISO 8601 UTC hợp lệ.');
  const date = new Date(value);
  invalid(date.toISOString().slice(0, 19) === value.slice(0, 19), 'Thời gian không tồn tại.');
  return date.toISOString();
}
function assertClock(value, now = new Date()) { assert(Date.parse(value) <= +now + 120000, 400, 'Giờ bấm vượt giờ máy chủ quá 120 giây.', 'CLOCK_AHEAD'); }
function queryKeys(query, allowed = []) { assert(Object.keys(query).every(key => allowed.includes(key)), 400, 'Tham số truy vấn không hợp lệ.', 'INVALID_QUERY'); }
module.exports = { invalid, objectId, clientId, wave, utcDate, assertClock, queryKeys };
