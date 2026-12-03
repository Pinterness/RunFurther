// Dựng file CSV cho ban tổ chức (P25): danh sách người chạy và báo cáo doanh thu, mở bằng Excel.
// Chạy ở trình duyệt: API trả JSON, trang ban tổ chức tự dựng CSV rồi tải về.

// Excel chỉ đọc đúng UTF-8 (tiếng Việt có dấu) khi file mở đầu bằng BOM.
const BOM = '﻿';
// Ô bắt đầu bằng các ký tự này bị Excel hiểu là công thức. Họ tên, CLB… do người chạy tự nhập, nên một tên như
// =HYPERLINK("http://…") sẽ chạy khi ban tổ chức mở file (CSV injection). Thêm dấu ' làm Excel coi đó là chữ.
const FORMULA_START = /^[=+\-@\t\r]/;

// Giống số điện thoại: chỉ chữ số, dấu + ở đầu, khoảng trắng, chấm, gạch ngang. Không có " nên không thoát được khỏi ="...".
const PHONE_LIKE = /^\+?[\d .-]+$/;

const quote = text => '"' + text.replaceAll('"', '""') + '"';

/**
 * Chuyển một giá trị thành một ô CSV đã bọc ngoặc kép và đã chặn chèn công thức.
 * @param {unknown} value Giá trị của ô; null và undefined thành ô trống. Số giữ nguyên, kể cả số âm.
 * @returns {string} Ô CSV.
 */
export function csvCell(value) {
  if (value === null || value === undefined) return '""';
  if (typeof value === 'number') return quote(String(value));
  const text = String(value);
  return quote(FORMULA_START.test(text) ? "'" + text : text);
}

/**
 * Dựng nội dung file CSV: dòng tiêu đề rồi từng dòng dữ liệu, xuống dòng kiểu Windows (CRLF) như Excel.
 * @param {object[]} rows Các dòng dữ liệu.
 * @param {{ label: string, value: (row: object) => unknown, text?: boolean }[]} columns Các cột. `text: true` dành cho
 *   cột như SĐT: chuỗi giống số điện thoại được ghi dạng ="0901…" để Excel không bỏ số 0 ở đầu, cũng không hiện dấu '
 *   thừa trước +84. Chỉ bọc khi chuỗi chỉ gồm chữ số, +, khoảng trắng, chấm, gạch ngang, nên không mở đường cho công thức.
 * @returns {string} Nội dung file, mở đầu bằng BOM.
 */
export function toCsv(rows, columns) {
  const cell = (column, row) => {
    const value = column.value(row);
    if (column.text && typeof value === 'string' && PHONE_LIKE.test(value) && /\d/.test(value)) return quote('="' + value + '"');
    return csvCell(value);
  };
  const lines = [columns.map(column => csvCell(column.label)).join(',')];
  for (const row of rows) lines.push(columns.map(column => cell(column, row)).join(','));
  return BOM + lines.join('\r\n');
}
