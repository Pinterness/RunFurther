// Đọc bảng kết quả ban tổ chức dán vào ô nhập hàng loạt (P25). Cột theo thứ tự: BIB, Chip time, Gun time, Trạng thái.
// Chỉ tách dòng và cột; kiểm BIB, giờ và trạng thái là việc của API (POST .../results/bulk) để luật nằm một chỗ.

// Khớp BULK_RESULT_LIMIT của API, để báo ngay trên trang thay vì chờ server từ chối.
export const RESULT_IMPORT_LIMIT = 2000;

// Copy từ Excel cho ra tab. File CSV từ Excel cài tiếng Việt dùng chấm phẩy (vì dấu phẩy là dấu thập phân), còn lại dấu phẩy.
const delimiterOf = line => (line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',');
// Bỏ khoảng trắng và ngoặc kép bao ô, như khi mở file CSV bằng trình soạn thảo rồi copy.
const clean = cell => {
  const text = (cell ?? '').trim();
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1).replaceAll('""', '"').trim() : text;
};
const SKIPPED_STATUSES = ['DNF', 'DNS'];

/**
 * @param {string} text Nội dung ô dán.
 * @returns {{ rows: { bib: string, chipTime: string, gunTime: string, status: string }[], lines: number[] }}
 *   rows gửi thẳng lên API; lines[i] là số dòng (đếm từ 1) của rows[i] trong ô dán, để báo lỗi đúng chỗ người dùng nhìn.
 */
export function parseResultTable(text) {
  const rows = [], lines = [];
  let seenData = false;
  String(text ?? '').split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const [bib = '', chip = '', gun = '', status = ''] = line.split(delimiterOf(line)).map(clean);
    // Dòng tiêu đề (ô đầu có chữ "BIB") chỉ có thể là dòng có chữ đầu tiên.
    if (!seenData && /bib/i.test(bib)) { seenData = true; return; }
    seenData = true;
    // Nhiều bảng ghi DNF/DNS ngay ở cột chip time thay vì cột trạng thái.
    const chipAsStatus = !status && SKIPPED_STATUSES.includes(chip.toUpperCase());
    rows.push({ bib, chipTime: chipAsStatus ? '' : chip, gunTime: gun, status: chipAsStatus ? chip.toUpperCase() : status });
    lines.push(index + 1);
  });
  return { rows, lines };
}
