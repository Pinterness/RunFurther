'use client';
// Nhập kết quả cả giải bằng cách dán bảng (P25). Bước 1 dán, bước 2 "Kiểm tra" (API chạy thử, không ghi),
// bước 3 "Lưu kết quả" chỉ mở khi lần kiểm gần nhất không còn lỗi và nội dung ô dán chưa bị sửa sau lần kiểm đó.
import { useState } from 'react';
import Link from 'next/link';
import { api } from '../../lib/clientApi';
import { parseResultTable, RESULT_IMPORT_LIMIT } from '../../lib/resultImport';

const SAMPLE = 'BIB\tChip time\tGun time\tTrạng thái\n21K-0001\t1:52:07\t1:53:10\tFINISHED\n21K-0002\t\t\tDNF\n5K-0103\t\t\tDNS\n21K-0004\t\t\tDQ';
const count = value => value.toLocaleString('vi-VN');

export default function ResultImport({ endpoint, resultsHref, cancelled = false }) {
  const [text, setText] = useState(''), [check, setCheck] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const parsed = parseResultTable(text);
  const fresh = check && check.text === text;
  const canCheck = !busy && parsed.rows.length > 0;
  const canSave = fresh && check.errors.length === 0 && check.valid > 0 && !busy;

  // API báo lỗi theo thứ tự dòng gửi lên (đếm từ 1); đổi sang số dòng người dùng thấy trong ô dán,
  // kể cả số dòng nhắc tới trong lỗi BIB trùng (ô dán có dòng tiêu đề, dòng trống nên hai cách đếm lệch nhau).
  const lineOf = row => parsed.lines[row - 1] ?? row;
  const withLines = errors => errors.map(item => ({
    ...item,
    line: lineOf(item.row),
    message: item.duplicateOf ? `BIB ${item.bib} trùng với dòng ${lineOf(item.duplicateOf)}.` : item.message,
  }));

  function readRows() {
    if (!parsed.rows.length) { setError('Dán ít nhất một dòng kết quả vào ô bên dưới.'); return null; }
    if (parsed.rows.length > RESULT_IMPORT_LIMIT) { setError(`Mỗi lần nhập tối đa ${count(RESULT_IMPORT_LIMIT)} dòng; ô dán đang có ${count(parsed.rows.length)} dòng. Hãy chia thành nhiều lần.`); return null; }
    return parsed.rows;
  }
  // Nút dùng aria-disabled thay cho disabled: nút bị disabled thì mất focus (focus rơi về <body>) và bị bỏ qua khi bấm Tab,
  // người dùng bàn phím không biết nút có tồn tại. Vì vậy hàm xử lý phải tự chặn khi chưa được bấm.
  async function runCheck() {
    if (!canCheck) return;
    setError(''); setNotice(''); setCheck(null);
    const rows = readRows(); if (!rows) return;
    setBusy('check');
    try {
      const result = await api(endpoint + '/results/bulk', { method: 'POST', body: JSON.stringify({ rows, dryRun: true }) });
      setCheck({ text, valid: result.valid, replacing: result.replacing, errors: withLines(result.errors) });
    } catch (failure) { setError(failure.message); } finally { setBusy(''); }
  }
  async function save() {
    if (!canSave) return;
    setError(''); setNotice('');
    const rows = readRows(); if (!rows) return;
    setBusy('save');
    try {
      const result = await api(endpoint + '/results/bulk', { method: 'POST', body: JSON.stringify({ rows }) });
      setNotice(`Đã lưu kết quả của ${count(result.saved)} người chạy.`); setText(''); setCheck(null);
    } catch (failure) {
      // Server kiểm lại lúc lưu: vé có thể vừa bị hủy sau lần kiểm, thì hiện lỗi theo dòng như lần kiểm.
      // Lỗi khác (danh sách vé vừa đổi, giải bị tạm ngừng) làm lần kiểm cũ hết giá trị, nên bỏ nó để nút Lưu khóa lại.
      const errors = failure.data?.details?.errors;
      setCheck(Array.isArray(errors) ? { text, valid: 0, replacing: 0, errors: withLines(errors) } : null);
      setError(failure.message);
    } finally { setBusy(''); }
  }

  if (cancelled) return <section className="organizer-panel result-import"><h2>Nhập kết quả</h2><p className="notice">Giải đã hủy nên không có kết quả để nhập.</p></section>;
  return <section className="organizer-panel result-import" aria-labelledby="result-import-title">
    <div className="result-import-head">
      <div><p className="section-index">Kết quả · nhập cả giải</p><h2 id="result-import-title">Dán bảng kết quả</h2></div>
      {resultsHref && <Link className="text-action" href={resultsHref}>Xem bảng kết quả công khai</Link>}
    </div>
    <ol className="result-import-steps">
      <li><strong>Dán bảng</strong> chép từ Excel hoặc Google Sheets. Mỗi dòng một người, các cột theo đúng thứ tự: BIB, Chip time, Gun time, Trạng thái.</li>
      <li><strong>Kiểm tra</strong> để xem lỗi của từng dòng. Bước này chưa ghi gì.</li>
      <li><strong>Lưu kết quả</strong> khi không còn lỗi. Chỉ cần còn một dòng lỗi thì không dòng nào được ghi.</li>
    </ol>
    <details className="result-import-format"><summary>Xem mẫu bảng</summary>
      <pre>{SAMPLE}</pre>
      <p>FINISHED (về đích): cần chip time hoặc giờ súng dạng giờ:phút:giây, ví dụ 1:52:07. DNF (bỏ cuộc), DNS (không xuất phát) và DQ (truất quyền): để trống cột giờ, hoặc ghi DNF/DNS/DQ thẳng vào cột chip time. Cột trạng thái để trống thì hiểu là FINISHED. Dòng tiêu đề có chữ BIB ở ô đầu sẽ được bỏ qua.</p>
    </details>
    <label className="result-import-input">Bảng kết quả
      <textarea value={text} onChange={e => { setText(e.target.value); setNotice(''); }} rows={10} spellCheck={false} placeholder={'21K-0001\t1:52:07\t1:53:10\n21K-0002\tDNF'} readOnly={Boolean(busy)} aria-busy={Boolean(busy)} />
    </label>
    <p className="result-import-count">{parsed.rows.length ? `Đã nhận ${count(parsed.rows.length)} dòng.` : 'Chưa có dòng nào.'}{check && !fresh && ' Bảng đã thay đổi sau lần kiểm tra trước. Bấm Kiểm tra lại để lưu.'}</p>
    <div className="result-import-actions">
      <button type="button" className="quiet-button" aria-disabled={!canCheck} onClick={runCheck}>{busy === 'check' ? 'Đang kiểm tra...' : 'Kiểm tra'}</button>
      <button type="button" className="button-dark" aria-disabled={!canSave} onClick={save}>{busy === 'save' ? 'Đang lưu...' : canSave ? `Lưu kết quả (${count(check.valid)} người)` : 'Lưu kết quả'}</button>
    </div>
    {/* Vùng thông báo luôn có sẵn trên trang, chỉ đổi chữ bên trong: trình đọc màn hình mới chắc chắn đọc khi chữ đổi.
        Bảng lỗi nằm ngoài vùng này để không bị đọc hết một lượt. */}
    <div className="result-import-feedback" aria-live="polite">
      {error && <p className="notice notice-error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
      {fresh && !check.errors.length && <p className="result-import-ok">Không có lỗi. Sẵn sàng lưu {count(check.valid)} dòng{check.replacing ? `; ${count(check.replacing)} người trong số này đã có kết quả, lưu sẽ thay bằng kết quả mới` : ''}.</p>}
      {fresh && check.errors.length > 0 && <p className="result-import-error-count"><strong>{count(check.errors.length)} dòng lỗi.</strong> Sửa trong ô dán rồi bấm Kiểm tra lại.</p>}
    </div>
    {fresh && check.errors.length > 0 && <div className="organizer-table-wrap" role="region" aria-label="Lỗi theo dòng" tabIndex={0}><table className="organizer-table"><thead><tr><th scope="col">Dòng</th><th scope="col">BIB</th><th scope="col">Lỗi</th></tr></thead>
      <tbody>{check.errors.map(item => <tr key={item.row}><td>{item.line}</td><td>{item.bib || '—'}</td><td>{item.message}</td></tr>)}</tbody></table></div>}
  </section>;
}
