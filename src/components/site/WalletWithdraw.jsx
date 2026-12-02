'use client';
import { useRef, useState } from 'react';
import { api } from '../../lib/clientApi';
import { formatDateTime, formatVnd } from '../../lib/format';
import { useApiQuery } from '../../lib/useApiQuery';
import { DEFAULT_WITHDRAW_MIN, OPEN_WITHDRAWAL_STATUSES, WITHDRAWAL_STATUS_LABELS } from '../../lib/withdrawals';
import Modal from './Modal';
import './withdraw.css';

const BLANK = { amount: '', bankName: '', accountNumber: '', accountName: '' };
// Ba chặng của một yêu cầu còn mở: tiền đã rời số dư khả dụng ngay ở chặng 2, nên không ai tiêu trùng được. Chặng 3
// sáng lên khi Super Admin đã nhận xử lý; từ lúc đó không hủy được nữa (admin có thể đang chuyển khoản).
const STEPS = ['Gửi yêu cầu', 'Đang giữ tiền', 'Super Admin chuyển khoản'];

function WithdrawForm({ balance, minAmount, onCreated }) {
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const banks = useApiQuery('/banks').data?.banks ?? [];
  const update = (field) => (event) => { setForm({ ...form, [field]: event.target.value }); setError(''); };
  const tooLittle = balance < minAmount;

  async function submit(event) {
    event.preventDefault();
    // Chặn bấm hai lần liên tiếp trước khi React kịp khóa nút; server vẫn chỉ cho một yêu cầu đang chờ.
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const created = await api('/withdrawals', {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(form.amount),
          bank: { name: form.bankName, accountNumber: form.accountNumber, accountName: form.accountName },
        }),
      });
      setForm(BLANK);
      onCreated(created);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (tooLittle) {
    return <p className="withdraw-empty">Cần tối thiểu {formatVnd(minAmount)} trong ví để rút. Số dư hiện có {formatVnd(balance)}.</p>;
  }
  return (
    <form className="withdraw-form" onSubmit={submit}>
      <label className="withdraw-amount">
        Số tiền rút (đ)
        <span>
          <input type="number" inputMode="numeric" min={minAmount} max={balance} step="1" required value={form.amount} onChange={update('amount')} />
          <button type="button" className="quiet-button" onClick={() => setForm({ ...form, amount: String(balance) })}>Rút hết</button>
        </span>
        <small>Tối thiểu {formatVnd(minAmount)}, tối đa bằng số dư {formatVnd(balance)}.</small>
      </label>
      <label>
        Ngân hàng nhận
        <input list="withdraw-banks" required minLength={2} maxLength={100} placeholder="VD: Vietcombank" value={form.bankName} onChange={update('bankName')} />
        <datalist id="withdraw-banks">{banks.map((bank) => <option key={bank.bin} value={bank.shortName}>{bank.name}</option>)}</datalist>
      </label>
      <label>
        Số tài khoản
        <input inputMode="numeric" pattern="\d{6,20}" title="6–20 chữ số" required value={form.accountNumber} onChange={update('accountNumber')} />
      </label>
      <label className="withdraw-wide">
        Tên chủ tài khoản
        <input required minLength={2} maxLength={100} placeholder="VIẾT HOA, KHÔNG DẤU, như trên thẻ" value={form.accountName} onChange={update('accountName')} />
      </label>
      <p className="withdraw-note withdraw-wide">Số tiền bị giữ ngay khi gửi, nên không dùng để mua vé được nữa. Super Admin chuyển khoản tay trong giờ hành chính; bị từ chối hay bạn tự hủy thì tiền về lại ví.</p>
      {error && <p role="alert" className="notice notice-error withdraw-wide">{error}</p>}
      <div className="withdraw-wide"><button className="button-primary" disabled={busy}>{busy ? 'Đang gửi…' : 'Gửi yêu cầu rút tiền'}</button></div>
    </form>
  );
}

function PendingCard({ withdrawal, onCancel }) {
  const processing = withdrawal.status === 'PROCESSING';
  return (
    <article className="withdraw-hold" aria-label="Yêu cầu rút đang mở" data-status={withdrawal.status}>
      <div className="withdraw-hold-head">
        <span>{processing ? 'Super Admin đang chuyển khoản' : 'Đang giữ để chuyển'}</span>
        <strong>{formatVnd(withdrawal.amount)}</strong>
      </div>
      <ol className="withdraw-steps">
        {STEPS.map((step, index) => <li key={step} data-done={index < (processing ? 3 : 2)}>{step}</li>)}
      </ol>
      <p className="withdraw-dest">{withdrawal.bank.name} · {withdrawal.bank.accountNumber} · {withdrawal.bank.accountName}</p>
      <p className="withdraw-meta">Gửi lúc {formatDateTime(withdrawal.createdAt)}</p>
      {processing
        ? <p className="withdraw-meta">Super Admin đã nhận xử lý và có thể đang chuyển tiền, nên yêu cầu không hủy được nữa. Tiền thường về tài khoản trong ngày làm việc.</p>
        : <button type="button" className="quiet-button" onClick={onCancel}>Hủy yêu cầu</button>}
    </article>
  );
}

function History({ items }) {
  if (!items.length) return null;
  return (
    <div className="withdraw-history">
      <h3>Lịch sử rút tiền</h3>
      {items.map((item) => (
        <div className="withdraw-row" key={item._id} data-status={item.status}>
          <span>
            <strong>{formatVnd(item.amount)}</strong>
            <small>{item.bank.name} · {item.bank.accountNumber} · {formatDateTime(item.createdAt)}</small>
            {item.transferRef && <small>Mã giao dịch: {item.transferRef}</small>}
            {item.adminNote && <small>Lý do: {item.adminNote}</small>}
          </span>
          <span className="withdraw-status">{WITHDRAWAL_STATUS_LABELS[item.status] ?? item.status}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Khối "Rút tiền" của trang ví: form gửi yêu cầu, yêu cầu đang chờ (hủy được) và lịch sử.
 * @param {object} props Thuộc tính.
 * @param {number} props.balance Số dư khả dụng từ GET /api/wallet.
 * @param {() => void} props.onChanged Tải lại số dư và lịch sử giao dịch sau khi gửi hoặc hủy.
 * @returns {JSX.Element} Khối rút tiền.
 */
export default function WalletWithdraw({ balance, onChanged }) {
  const query = useApiQuery('/withdrawals');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const items = query.data?.withdrawals ?? [];
  const minAmount = query.data?.minAmount ?? DEFAULT_WITHDRAW_MIN;
  const pending = items.find((item) => OPEN_WITHDRAWAL_STATUSES.includes(item.status));

  function changed(message) {
    setNotice(message);
    query.reload();
    onChanged();
  }

  async function cancel() {
    setBusy(true);
    setError('');
    try {
      const result = await api(`/withdrawals/${confirming._id}/cancel`, { method: 'POST' });
      setConfirming(null);
      changed(`Đã hủy yêu cầu. ${formatVnd(result.withdrawal.amount)} đã về lại ví.`);
    } catch (requestError) {
      setError(requestError.message);
      query.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel withdraw-panel" aria-labelledby="withdraw-title">
      <div className="withdraw-title">
        <h2 id="withdraw-title">Rút tiền về ngân hàng</h2>
        <p>Tiền trong ví, ví dụ tiền bán BIB trên marketplace, rút về tài khoản ngân hàng của bạn tại đây.</p>
      </div>
      {notice && <p role="status" className="notice">{notice}</p>}
      {query.error && <p role="alert" className="notice notice-error">{query.error.message} <button type="button" onClick={query.reload}>Thử lại</button></p>}
      {/* Chờ cả số dư lẫn danh sách, để không chớp dòng "chưa đủ tiền" trước khi số dư về. */}
      {(query.loading && !query.data) || balance === undefined ? (
        <p role="status">Đang tải yêu cầu rút…</p>
      ) : pending ? (
        <PendingCard withdrawal={pending} onCancel={() => { setError(''); setConfirming(pending); }} />
      ) : (
        <WithdrawForm balance={balance} minAmount={minAmount} onCreated={(created) => changed(`Đã gửi yêu cầu rút ${formatVnd(created.withdrawal.amount)}. Số tiền này đang được giữ.`)} />
      )}
      <History items={items.filter((item) => !OPEN_WITHDRAWAL_STATUSES.includes(item.status))} />
      {confirming && (
        <Modal title="Hủy yêu cầu rút tiền?" busy={busy} onClose={() => setConfirming(null)}>
          <p className="dialog-copy">{formatVnd(confirming.amount)} sẽ về lại ví ngay và dùng được để mua vé. Muốn rút lại thì gửi yêu cầu mới.</p>
          {error && <p role="alert" className="notice notice-error">{error}</p>}
          <div className="dialog-actions">
            <button type="button" className="button-dark" disabled={busy} onClick={cancel}>{busy ? 'Đang hủy…' : 'Hủy yêu cầu'}</button>
            <button type="button" className="text-action" disabled={busy} onClick={() => setConfirming(null)}>Giữ yêu cầu</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
