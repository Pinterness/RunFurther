// Nhóm cự ly và mức giá của bộ lọc giải, dùng chung cho API (services/eventSearch.js) và giao diện (EventFilters).
// Ban tổ chức nhập cự ly thật (21,0975 km; 42,195 km), nên mỗi nhóm là một khoảng có dung sai và các khoảng nối liền
// nhau, không để lọt cự ly nào: 3K vào 5K, 25K vào "Khác", 43K vào Full.
const DISTANCE_GROUPS = Object.freeze({
  '5k': Object.freeze({ label: '5K', min: 0, max: 7 }),
  '10k': Object.freeze({ label: '10K', min: 7, max: 20 }),
  half: Object.freeze({ label: '21K Half', min: 20, max: 22.5 }),
  full: Object.freeze({ label: '42K Full', min: 41, max: 43.5 }),
  ultra: Object.freeze({ label: 'Ultra (trên 42K)', min: 43.5 }),
  other: Object.freeze({ label: 'Khác', min: 22.5, max: 41 }),
});

// Mức giá theo giá vé của chính cự ly đang lọc (không phải giá thấp nhất của cả giải).
const PRICE_BUCKETS = Object.freeze({
  free: Object.freeze({ label: 'Miễn phí', range: Object.freeze({ $eq: 0 }) }),
  under300: Object.freeze({ label: 'Dưới 300.000đ', range: Object.freeze({ $gt: 0, $lt: 300000 }) }),
  '300to700': Object.freeze({ label: '300.000 – 700.000đ', range: Object.freeze({ $gte: 300000, $lte: 700000 }) }),
  over700: Object.freeze({ label: 'Trên 700.000đ', range: Object.freeze({ $gt: 700000 }) }),
});

/**
 * Nhóm cự ly chứa một quãng đường.
 * @param {number} km Quãng đường (km).
 * @returns {string|null} Khóa nhóm, ví dụ 'half'; null khi không phải số hợp lệ.
 */
function distanceGroupOf(km) {
  if (!Number.isFinite(km) || km < 0) return null;
  return Object.keys(DISTANCE_GROUPS).find(key => {
    const { min, max } = DISTANCE_GROUPS[key];
    return km >= min && (max === undefined || km < max);
  }) || null;
}

/**
 * Nhãn cự ly hiển thị, sinh từ quãng đường thay cho mã ban tổ chức tự gõ ("10KM" cạnh "10K" là cùng một cự ly).
 * Quãng đường gần số nguyên thì làm tròn (21,0975 km thành 21K, 42,195 km thành 42K); còn lại giữ một chữ số lẻ.
 * @param {number} km
 * @returns {string}
 */
function distanceLabel(km) {
  const whole = Math.round(km);
  if (Math.abs(km - whole) < 0.25) return whole + 'K';
  return (Math.round(km * 10) / 10).toLocaleString('vi-VN') + 'K';
}

module.exports = { DISTANCE_GROUPS, PRICE_BUCKETS, distanceGroupOf, distanceLabel };
