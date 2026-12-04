// Hai file CSV ban tổ chức tải ở trang quản lý giải (P25): danh sách người chạy và báo cáo doanh thu.
// Dữ liệu vào là đúng dạng API trả: GET /api/admin/events/:eventId/runners/export và .../revenue.
import { toCsv } from './csv.js';
import { ticketStatuses } from './statusLabels.js';

const yesNo = value => (value ? 'Có' : 'Chưa');
// Giữ nguyên chữ DNF/DNS mà giới chạy bộ quen dùng, kèm nghĩa tiếng Việt. Chưa nhập kết quả thì để ô trống.
export const RESULT_LABELS = { FINISHED: 'Về đích', DNF: 'DNF (bỏ cuộc)', DNS: 'DNS (không xuất phát)', DQ: 'DQ (truất quyền)' };

const RUNNER_COLUMNS = [
  { label: 'BIB', value: row => row.bibNumber },
  { label: 'Họ tên', value: row => row.fullName },
  { label: 'Cự ly', value: row => row.category },
  { label: 'Km', value: row => row.distance },
  { label: 'Giới tính', value: row => row.gender },
  { label: 'Size áo', value: row => row.shirtSize },
  { label: 'SĐT', value: row => row.phone, text: true },
  { label: 'Trạng thái vé', value: row => ticketStatuses[row.status] || row.status },
  { label: 'Check-in', value: row => yesNo(row.checkedIn) },
  { label: 'Nhận kit', value: row => yesNo(row.kitCollected) },
  { label: 'Kết quả', value: row => RESULT_LABELS[row.resultStatus] ?? '' },
  { label: 'Chip time', value: row => row.chipTime },
  { label: 'Gun time', value: row => row.gunTime },
];

// Số tiền để dạng số (không kèm "đ", không dấu chấm) để ban tổ chức cộng, lọc được trong Excel.
const REVENUE_COLUMNS = [
  { label: 'Mã cự ly', value: row => row.code },
  { label: 'Cự ly', value: row => row.name },
  { label: 'Km', value: row => row.distance },
  { label: 'Vé đã bán', value: row => row.paidCount },
  { label: 'Tổng tiền (đ)', value: row => row.grossAmount },
  { label: 'Giảm bằng RunPoints (đ)', value: row => row.pointsDiscount },
  { label: 'Thực thu (đ)', value: row => row.collectedAmount },
  { label: 'Vé đã hủy', value: row => row.cancelledCount },
  { label: 'Đã hoàn vào ví (đ)', value: row => row.refundedAmount },
];

/** @param {object[]} rows Các dòng `rows` của API xuất người chạy. @returns {string} Nội dung file CSV. */
export const runnersCsv = rows => toCsv(rows, RUNNER_COLUMNS);

/**
 * @param {{ categories: object[], totals: object }} report Kết quả API doanh thu.
 * @returns {string} Nội dung file CSV, dòng cuối là tổng cộng.
 */
export function revenueCsv(report) {
  // Dòng không có tên: cự ly đã bị xóa (còn categoryId), hoặc khoản hoàn mà đơn gốc không còn nên không biết cự ly
  // (categoryId null). Ghi rõ để người đọc biết khoản tiền đó thuộc đâu.
  const nameOf = row => (row.categoryId === null ? 'Không rõ cự ly (thiếu đơn gốc)' : 'Cự ly đã xóa');
  const rows = report.categories.map(row => (row.name === null ? { ...row, name: nameOf(row) } : row));
  return toCsv([...rows, { ...report.totals, code: null, name: 'Tổng cộng', distance: null }], REVENUE_COLUMNS);
}

/**
 * Tên file tải về, ví dụ "hue-marathon-2027-nguoi-chay-2026-12-04.csv". Ngày lấy theo giờ Việt Nam.
 * @param {string} slug Đường dẫn của giải.
 * @param {'nguoi-chay' | 'doanh-thu'} kind Loại file.
 * @param {Date} [now] Thời điểm tải.
 * @returns {string}
 */
export function exportFileName(slug, kind, now = new Date()) {
  // Lịch en-CA viết ngày dạng YYYY-MM-DD, nên tên file xếp theo ngày được.
  const day = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  return `${slug}-${kind}-${day}.csv`;
}
