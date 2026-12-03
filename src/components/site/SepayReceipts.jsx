'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/clientApi';
import { formatDateTime, formatVnd } from '../../lib/format';
import './topup.css';

const REASONS = {
  AMOUNT_MISMATCH: 'Số tiền không khớp', BANK_SNAPSHOT_MISMATCH: 'Khác tài khoản nhận của đơn',
  PAYMENT_BEFORE_ORDER: 'Tiền đến trước khi tạo đơn', PAYMENT_AFTER_EXPIRY: 'Chuyển sau hạn thanh toán',
  MISSING_OR_AMBIGUOUS_CODE: 'Thiếu mã hoặc có nhiều mã thanh toán', WRONG_PAYMENT_FLOW: 'Sai luồng thanh toán',
  ORDER_NOT_FOUND: 'Không tìm thấy đơn thuộc kết nối này', BOOKING_ALREADY_PAID_OR_CANCELLED: 'Vé đã thanh toán hoặc đã hủy',
  PAYMENT_ALREADY_REVIEWED: 'Lệnh đã được xử lý', BANK_REFERENCE_USED: 'Mã giao dịch đã được sử dụng',
  USER_INACTIVE: 'Tài khoản người dùng đang khóa', WALLET_INACTIVE: 'Ví đang khóa',
  NO_CAPACITY_FOR_DELAYED_PAYMENT: 'Thông báo đến chậm và giải đã hết chỗ', ORDER_UNAVAILABLE: 'Đơn không đủ điều kiện hoàn tất',
  EVENT_NOT_PAYABLE: 'Giải chưa mở bán, đã hủy hoặc đã kết thúc', EVENT_UNAVAILABLE: 'Giải đang bị ẩn hoặc tạm ngừng',
  ALREADY_REGISTERED: 'Người chuyển đã có vé giải này, cần hoàn tiền', BIB_UNAVAILABLE: 'Chưa cấp được số BIB, kiểm tra số BIB của cự ly',
  DUPLICATE_RECORD: 'Trùng dữ liệu khi cấp vé, cần đối soát',
};
// Tiền đã đến mà không cấp được vé cho đơn: chủ giải cộng được vào ví người chuyển (P24). Khớp EXCESS_REASONS ở server.
const EXCESS_REASONS = ['BOOKING_ALREADY_PAID_OR_CANCELLED', 'ALREADY_REGISTERED', 'PAYMENT_AFTER_EXPIRY', 'EVENT_NOT_PAYABLE'];

// canCredit: chỉ trang của chủ giải; Super Admin xem biên nhận nạp ví, không cộng tiền vé thay chủ giải.
export default function SepayReceipts({ endpoint, canCredit = false }) {
  const [receipts, setReceipts] = useState([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(null), [notice, setNotice] = useState('');
  const [cursor, setCursor] = useState(null);
  async function load(before) {
    setBusy(true); setError('');
    try {
      const query = new URLSearchParams({ status: 'REVIEW' });
      if (before) query.set('before', before);
      const result = await api(endpoint + '/receipts?' + query);
      setReceipts(previous => before ? [...previous, ...result.receipts] : result.receipts);
      setCursor(result.nextCursor);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  useEffect(() => { load(); }, [endpoint]);
  async function retry(id) {
    setBusy(true); setError('');
    try { await api(endpoint + '/receipts/' + id + '/retry', { method: 'POST' }); await load(); }
    catch (e) { setError(e.message); setBusy(false); }
  }
  async function creditWallet(item) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(endpoint + '/receipts/' + item._id + '/credit-wallet', { method: 'POST' });
      setConfirming(null); setNotice(`Đã cộng ${formatVnd(item.amount)} của đơn ${item.transferCode} vào ví người chuyển.`);
      await load();
    } catch (e) { setError(e.message); setBusy(false); }
  }
  return <section className="organizer-panel sepay-receipts" aria-label="Giao dịch SePay cần đối soát">
    <div className="organizer-row-actions"><h3>Giao dịch ngân hàng cần kiểm tra</h3><button type="button" className="quiet-button" disabled={busy} onClick={() => load()}>Làm mới</button></div>
    <p className="organizer-hint">Các khoản dưới đây chưa được tự động xử lý. Kiểm tra sao kê trước khi duyệt thủ công hoặc hoàn tiền. Kiểm tra lại chỉ đối chiếu giao dịch gốc, không bỏ qua điều kiện thanh toán.</p>
    {error && <p role="alert" className="notice notice-error">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {!receipts.length && <p className="runner-empty" role="status">{busy ? 'Đang tải giao dịch…' : 'Chưa có giao dịch SePay cần kiểm tra.'}</p>}
    <div className="organizer-staff-list">{receipts.map(item => <article className="organizer-staff" key={item._id}>
      <div><h4>{formatVnd(item.amount)} · {item.transferCode || 'Chưa xác định mã đơn'}</h4>
        <p>{REASONS[item.reason] || item.reason}</p><small>{item.referenceCode} · {formatDateTime(item.paidAt)}</small>
        <p>{item.content}</p></div>
      <div className="organizer-row-actions">
        <button type="button" className="quiet-button" disabled={busy} onClick={() => retry(item._id)}>Kiểm tra lại</button>
        {canCredit && EXCESS_REASONS.includes(item.reason) && confirming !== item._id && <button type="button" className="button-dark" disabled={busy} onClick={() => setConfirming(item._id)}>Cộng vào ví người chuyển</button>}
      </div>
      {confirming === item._id && <div className="refund-confirm" role="group" aria-label={'Xác nhận cộng ' + formatVnd(item.amount) + ' vào ví'}>
        <p>Đối chiếu sao kê trước: khoản {formatVnd(item.amount)} ({item.referenceCode}) đã vào tài khoản của giải. Số tiền được cộng vào phần ví chỉ dùng mua vé của chủ đơn {item.transferCode}, và ghi là bạn nợ nền tảng khoản này. Không hoàn tác được.</p>
        <div className="organizer-row-actions"><button type="button" className="button-danger" disabled={busy} onClick={() => creditWallet(item)}>{busy ? 'Đang cộng...' : 'Xác nhận cộng ' + formatVnd(item.amount)}</button><button type="button" className="text-action" disabled={busy} onClick={() => setConfirming(null)}>Thôi</button></div>
      </div>}
    </article>)}</div>
    {cursor && <button type="button" className="quiet-button" disabled={busy} onClick={() => load(cursor)}>Xem thêm</button>}
  </section>;
}
