/**
 * Formats an amount of Vietnamese đồng the way the rest of the site does, e.g. 50000 → "50.000đ".
 * @param {number} amount Amount in VND.
 * @returns {string} Localised amount with the đ sign.
 */
export function formatVnd(amount) {
  return `${Number(amount).toLocaleString('vi-VN')}đ`;
}

/**
 * Giá vé để hiện cho người xem: 0 là "Miễn phí" (giải cộng đồng), còn lại như formatVnd.
 * @param {number} amount Amount in VND.
 * @returns {string}
 */
export function formatPrice(amount) {
  return Number(amount) === 0 ? 'Miễn phí' : formatVnd(amount);
}

// Luôn hiện giờ Việt Nam: trang server của Next trên Vercel chạy giờ UTC, không ghim múi giờ thì lệch 7 tiếng.
const VIETNAM = { timeZone: 'Asia/Ho_Chi_Minh' };

/**
 * Formats a date and time in Vietnamese (Vietnam time), or returns an empty string when the value is missing.
 * @param {string | number | Date | null | undefined} value Date input.
 * @returns {string} Localised date and time, e.g. "05:00:00 17/1/2027".
 */
export function formatDateTime(value) {
  return value ? new Date(value).toLocaleString('vi-VN', VIETNAM) : '';
}

/**
 * Ngày theo lịch Việt Nam, ví dụ "17/1/2027"; rỗng khi không có giá trị.
 * @param {string | number | Date | null | undefined} value Date input.
 * @returns {string}
 */
export function formatDate(value) {
  return value ? new Date(value).toLocaleDateString('vi-VN', VIETNAM) : '';
}
