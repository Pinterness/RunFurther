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
// Ngày và tháng đủ hai chữ số, giờ phút không kèm giây: thống nhất với ngày trên thẻ giải.
const DAY = { ...VIETNAM, day: '2-digit', month: '2-digit', year: 'numeric' };
const DAY_TIME = { ...DAY, hour: '2-digit', minute: '2-digit' };

/**
 * Formats a date and time in Vietnamese (Vietnam time), or returns an empty string when the value is missing.
 * @param {string | number | Date | null | undefined} value Date input.
 * @returns {string} Localised date and time, e.g. "05:00 17/01/2027".
 */
export function formatDateTime(value) {
  return value ? new Date(value).toLocaleString('vi-VN', DAY_TIME) : '';
}

/**
 * Ngày theo lịch Việt Nam, ví dụ "17/01/2027"; rỗng khi không có giá trị.
 * @param {string | number | Date | null | undefined} value Date input.
 * @returns {string}
 */
export function formatDate(value) {
  return value ? new Date(value).toLocaleDateString('vi-VN', DAY) : '';
}

/**
 * Phần ghi thêm số km sau tên cự ly, ví dụ ("Ultra", 42.195) → " (42,195 km)". Số thập phân dùng dấu phẩy kiểu Việt Nam
 * (42.195 dễ bị đọc thành 42 nghìn). Tên cự ly đã chứa số km, hoặc không có số km, thì trả chuỗi rỗng.
 * @param {string} name Tên cự ly.
 * @param {number} distance Số km.
 * @returns {string}
 */
export function distanceNote(name, distance) {
  if (!distance) return '';
  const km = Number(distance).toLocaleString('vi-VN');
  const label = String(name ?? '');
  return label.includes(km) || label.includes(String(distance)) ? '' : ` (${km} km)`;
}
