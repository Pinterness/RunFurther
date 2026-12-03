'use client';
// Nút tải file CSV ở trang ban tổ chức (P25): gọi API lấy JSON, dựng CSV ngay trên trình duyệt rồi tải về.
// Không cần server tạo file, nên không tốn thêm bộ nhớ hay băng thông ở Render.
import { useState } from 'react';
import { api } from '../../lib/clientApi';

/**
 * @param {object} props
 * @param {string} props.label Chữ trên nút.
 * @param {string} props.path Đường dẫn API trả JSON.
 * @param {(data: any) => string} props.build Dựng nội dung CSV từ JSON.
 * @param {() => string} props.fileName Tên file, tính lúc bấm để ngày luôn đúng.
 * @param {(data: any) => string} [props.warningOf] Lời nhắc sau khi tải (ví dụ file bị cắt ở 5.000 dòng); rỗng thì thôi.
 * @param {string} [props.note] Dòng nhắc cố định dưới nút.
 * @param {boolean} [props.disabled]
 */
export default function CsvDownloadButton({ label, path, build, fileName, warningOf, note, disabled = false }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [warning, setWarning] = useState('');
  const blocked = disabled || busy;
  async function download() {
    // aria-disabled thay cho disabled: nút disabled làm focus rơi về <body> lúc đang tải; vì vậy tự chặn bấm ở đây.
    if (blocked) return;
    setBusy(true); setError(''); setWarning('');
    try {
      const data = await api(path);
      const url = URL.createObjectURL(new Blob([build(data)], { type: 'text/csv;charset=utf-8' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: fileName() });
      document.body.append(link); link.click(); link.remove();
      // Thu hồi đường dẫn tạm sau khi trình duyệt đã bắt đầu tải, để không giữ file trong bộ nhớ của tab.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setWarning(warningOf?.(data) || '');
    } catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  return <div className="csv-download">
    <button type="button" className="quiet-button" aria-disabled={blocked} onClick={download}>{busy ? 'Đang chuẩn bị file...' : label}</button>
    {note && <small>{note}</small>}
    {/* Vùng thông báo luôn có sẵn, chỉ đổi chữ: trình đọc màn hình mới chắc chắn đọc lời nhắc file bị cắt. */}
    <p role="status" className={warning ? 'notice' : 'csv-download-status'}>{warning}</p>
    {error && <p role="alert" className="notice notice-error">{error}</p>}
  </div>;
}
