'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/clientApi';
import { formatVnd } from '../../lib/format';

// Bảng hoàn tiền của một giải (P24), dùng chung cho chủ giải (endpoint '/admin/events/:id') và Super Admin
// ('/admin/platform/events/:id'). Số liệu lấy từ GET .../refunds/summary; giải đã hủy thì có nút hoàn tất cả.
// Bước xác nhận làm ngay trong khung (không mở hộp thoại), vì ở trang quản trị khung này đã nằm trong một hộp thoại.
export default function EventRefundPanel({ endpoint, cancelled = false, onRefunded }) {
  const [summary, setSummary] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false), [result, setResult] = useState(null);
  async function load() {
    setError('');
    try { setSummary(await api(endpoint + '/refunds/summary')); } catch (err) { setError(err.message); }
  }
  useEffect(() => { load(); }, [endpoint]);

  async function refundAll() {
    setBusy(true); setError('');
    try {
      const report = await api(endpoint + '/refund-all', { method: 'POST' });
      setResult(report); setConfirming(false);
      await load();
      onRefunded?.(report);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  const owed = summary ? summary.refunded.organizerOwes + summary.excess.amount : 0;
  return <section className={'refund-board' + (cancelled ? ' is-cancelled' : '')} aria-labelledby="refund-board-title">
    <div className="refund-board-head">
      <div><p className="section-index">{cancelled ? 'Giải đã hủy' : 'Vé hủy và tiền hoàn'}</p>
        <h2 id="refund-board-title">{cancelled ? 'Hoàn tiền cho người chạy' : 'Hoàn tiền của giải'}</h2></div>
      <button type="button" className="quiet-button" onClick={load} disabled={busy}>Làm mới</button>
    </div>
    {cancelled && <p className="organizer-hint">Mỗi vé đã trả được hoàn 100% vào ví của người đang giữ vé, không tính hạn hủy. Bấm lại nhiều lần, hay hai người cùng bấm, mỗi vé vẫn chỉ được hoàn một lần.</p>}
    {error && <p role="alert" className="notice notice-error">{error}</p>}
    {!summary && !error && <p role="status">Đang tải số liệu hoàn tiền...</p>}
    {summary && <dl className="refund-stats">
      <div className={summary.pending.count && cancelled ? 'is-pending' : ''}><dt>Vé đã trả chưa hoàn</dt><dd>{summary.pending.count}</dd><small>{formatVnd(summary.pending.amount)}</small></div>
      <div><dt>Vé đã hoàn</dt><dd>{summary.refunded.count}</dd><small>{formatVnd(summary.refunded.amount)}</small></div>
      <div><dt>Chuyển khoản thừa đã cộng ví</dt><dd>{summary.excess.count}</dd><small>{formatVnd(summary.excess.amount)}</small></div>
      <div className={owed ? 'is-owed' : ''}><dt>Chủ giải còn nợ nền tảng</dt><dd>{formatVnd(owed)}</dd><small>Tiền chuyển khoản đang ở tài khoản giải, nền tảng đã ứng vào ví người chạy</small></div>
    </dl>}
    {summary?.pendingTransfers?.count > 0 && <p className="refund-warning" role="note"><strong>{summary.pendingTransfers.count} khoản chuyển khoản ({formatVnd(summary.pendingTransfers.amount)}) người chạy đã báo nhưng chưa đối soát.</strong> Đơn chưa thành vé nên không nằm trong lượt hoàn. Đối chiếu sao kê ở tab Tiền vé, rồi từ chối và hoàn tay cho người chuyển.</p>}
    {cancelled && summary && (summary.pending.count > 0 ? <div className="refund-action">
      {!confirming ? <button type="button" className="button-danger" onClick={() => setConfirming(true)} disabled={busy}>
        Hoàn tiền cho tất cả ({summary.pending.count} vé · {formatVnd(summary.pending.amount)})
      </button> : <div className="refund-confirm" role="group" aria-label="Xác nhận hoàn tiền tất cả">
        <p>Hoàn {formatVnd(summary.pending.amount)} cho {summary.pending.count} vé. Vé trả bằng chuyển khoản được hoàn vào phần ví chỉ dùng mua vé, và số đó được ghi là chủ giải nợ nền tảng. Không hoàn tác được.</p>
        <div className="organizer-row-actions"><button type="button" className="button-danger" onClick={refundAll} disabled={busy}>{busy ? 'Đang hoàn tiền...' : 'Xác nhận hoàn'}</button><button type="button" className="text-action" onClick={() => setConfirming(false)} disabled={busy}>Thôi</button></div>
      </div>}
    </div> : <p className="refund-done">Mọi vé đã trả của giải đều đã được hoàn{summary.pendingTransfers?.count ? ', còn các khoản chuyển khoản chờ đối soát ở trên' : ''}.</p>)}
    {result && <div className="refund-result" role="status">
      <p>Lượt vừa chạy: hoàn {result.refunded} vé{result.alreadyRefunded ? `, ${result.alreadyRefunded} vé đã được hoàn từ trước` : ''}.{result.remaining > 0 ? ` Còn ${result.remaining} vé chưa tới lượt, bấm hoàn tiền tiếp.` : ''}</p>
      {result.failed.length > 0 && <><p className="notice notice-error">{result.failed.length} vé chưa hoàn được, cần đối soát tay:</p>
        <ul>{result.failed.map(item => <li key={item.bookingId}><code>{item.bookingId}</code> · {item.message}</li>)}</ul></>}
    </div>}
  </section>;
}
