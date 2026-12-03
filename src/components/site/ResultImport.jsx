'use client';
// Nhập kết quả cả giải bằng cách dán bảng (P25). Bước 1 dán, bước 2 "Kiểm tra" (API chạy thử, không ghi),
// bước 3 "Lưu kết quả" chỉ mở khi lần kiểm gần nhất không còn lỗi và nội dung ô dán chưa bị sửa sau lần kiểm đó.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '../../lib/clientApi';
import { parseResultTable, RESULT_IMPORT_LIMIT } from '../../lib/resultImport';

const SAMPLE = 'BIB\tChip time\tGun time\tTrạng thái\n21K-0001\t1:52:07\t1:53:10\tFINISHED\n21K-0002\t\t\tDNF\n5K-0103\t\t\tDNS';

export default function ResultImport({ endpoint, resultsHref, cancelled = false }) {
  const [text, setText] = useState(''), [check, setCheck] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  // Lúc kiểm hay lưu, nút và ô dán bị khóa nên focus rơi về <body>. Xong việc thì đưa focus tới phần báo kết quả,
  // để người dùng bàn phím và trình đọc màn hình biết ngay kết quả thay vì phải dò lại từ đầu trang.
  const feedback = useRef(null), [settled, setSettled] = useState(0);
  useEffect(() => { if (settled) feedback.current?.focus(); }, [settled]);
  const parsed = parseResultTable(text);
  const fresh = check && check.text === text;
  const canSave = fresh && check.errors.length === 0 && check.valid > 0 && !busy;

  // API báo lỗi theo thứ tự dòng gửi lên (đếm từ 1); đổi sang số dòng người dùng thấy trong ô dán.
  const withLines = errors => errors.map(item => ({ ...item, line: parsed.lines[item.row - 1] ?? item.row }));

  function readRows() {
    if (!parsed.rows.length) { setError('Dán ít nhất một dòng kết quả vào ô bên dưới.'); return null; }
    if (parsed.rows.length > RESULT_IMPORT_LIMIT) { setError(`Mỗi lần nhập tối đa ${RESULT_IMPORT_LIMIT.toLocaleString('vi-VN')} dòng; ô dán đang có ${parsed.rows.length.toLocaleString('vi-VN')} dòng. Hãy chia thành nhiều lần.`); return null; }
    return parsed.rows;
  }
  async function runCheck() {
    setError(''); setNotice(''); setCheck(null);
    const rows = readRows(); if (!rows) return;
    setBusy('check');
    try {
      const result = await api(endpoint + '/results/bulk', { method: 'POST', body: JSON.stringify({ rows, dryRun: true }) });
      setCheck({ text, valid: result.valid, replacing: result.replacing, errors: withLines(result.errors) });
    } catch (failure) { setError(failure.message); } finally { setBusy(''); setSettled(value => value + 1); }
  }
  async function save() {
    setError(''); setNotice('');
    const rows = readRows(); if (!rows) return;
    setBusy('save');
    try {
      const result = await api(endpoint + '/results/bulk', { method: 'POST', body: JSON.stringify({ rows }) });
      setNotice(`Đã lưu kết quả của ${result.saved.toLocaleString('vi-VN')} người chạy.`); setText(''); setCheck(null);
    } catch (failure) {
      // Server kiểm lại lúc lưu: vé có thể vừa bị hủy sau lần kiểm. Hiện lỗi theo dòng như lần kiểm.
      const errors = failure.data?.details?.errors;
      if (Array.isArray(errors)) setCheck({ text, valid: 0, replacing: 0, errors: withLines(errors) });
      setError(failure.message);
    } finally { setBusy(''); setSettled(value => value + 1); }
  }

  if (cancelled) return <section className="organizer-panel result-import"><h2>Nhập kết quả</h2><p className="notice">Giải đã hủy nên không có kết quả để nhập.</p></section>;
  return <section className="organizer-panel result-import" aria-labelledby="result-import-title">
    <div className="result-import-head">
      <div><p className="section-index">Kết quả · nhập cả giải</p><h2 id="result-import-title">Dán bảng kết quả</h2></div>
      {resultsHref && <Link className="text-action" href={resultsHref}>Xem bảng kết quả công khai</Link>}
    </div>
    <ol className="result-import-steps">
      <li><strong>Dán bảng</strong> copy từ Excel, mỗi dòng một người: BIB, Chip time, Gun time, Trạng thái.</li>
      <li><strong>Kiểm tra</strong> để xem lỗi theo từng dòng. Bước này chưa ghi gì.</li>
      <li><strong>Lưu kết quả</strong> khi không còn lỗi. Còn một dòng lỗi thì không dòng nào được ghi.</li>
    </ol>
    <details className="result-import-format"><summary>Xem mẫu bảng</summary>
      <pre>{SAMPLE}</pre>
      <p>FINISHED: về đích, cần chip time dạng giờ:phút:giây. DNF: bỏ cuộc, DNS: không xuất phát, cả hai để trống giờ (ghi DNF ngay ở cột chip time cũng được). Để trống trạng thái là FINISHED. Dòng tiêu đề được bỏ qua.</p>
    </details>
    <label className="result-import-input">Bảng kết quả
      <textarea value={text} onChange={e => { setText(e.target.value); setNotice(''); }} rows={10} spellCheck={false} placeholder={'21K-0001\t1:52:07\t1:53:10\n21K-0002\tDNF'} disabled={Boolean(busy)} />
    </label>
    <p className="result-import-count" aria-live="polite">{parsed.rows.length ? `Đã nhận ${parsed.rows.length.toLocaleString('vi-VN')} dòng.` : 'Chưa có dòng nào.'}{check && !fresh && ' Bảng đã sửa sau lần kiểm, hãy kiểm tra lại.'}</p>
    <div className="result-import-actions">
      <button type="button" className="quiet-button" disabled={Boolean(busy) || !parsed.rows.length} onClick={runCheck}>{busy === 'check' ? 'Đang kiểm tra...' : 'Kiểm tra'}</button>
      <button type="button" className="button-dark" disabled={!canSave} onClick={save}>{busy === 'save' ? 'Đang lưu...' : canSave ? `Lưu kết quả (${check.valid.toLocaleString('vi-VN')} người)` : 'Lưu kết quả'}</button>
    </div>
    <div ref={feedback} tabIndex={-1} className="result-import-feedback">
    {error && <p role="alert" className="notice notice-error">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {fresh && !check.errors.length && <p role="status" className="result-import-ok">Không có lỗi. {check.valid.toLocaleString('vi-VN')} dòng sẵn sàng lưu{check.replacing ? `, trong đó ${check.replacing.toLocaleString('vi-VN')} người đã có kết quả sẽ bị ghi đè` : ''}.</p>}
    {fresh && check.errors.length > 0 && <div className="result-import-errors">
      <p role="alert"><strong>{check.errors.length.toLocaleString('vi-VN')} dòng lỗi.</strong> Sửa trong ô dán rồi bấm Kiểm tra lại.</p>
      <div className="organizer-table-wrap" role="region" aria-label="Lỗi theo dòng" tabIndex={0}><table className="organizer-table"><thead><tr><th scope="col">Dòng</th><th scope="col">BIB</th><th scope="col">Lỗi</th></tr></thead>
        <tbody>{check.errors.map(item => <tr key={item.row}><td>{item.line}</td><td>{item.bib || '—'}</td><td>{item.message}</td></tr>)}</tbody></table></div>
    </div>}
    </div>
  </section>;
}
