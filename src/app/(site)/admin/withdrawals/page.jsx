'use client';
// /admin/withdrawals (P26): hàng chờ rút tiền ví, chỉ cho Super Admin. SePay chỉ nhận tiền vào, nên Super Admin chuyển
// khoản tay trong app ngân hàng rồi bấm "Đã chuyển" kèm mã giao dịch, hoặc từ chối kèm lý do (tiền tự hoàn vào ví).
// Server vẫn tự chặn bằng requireSuperAdmin; kiểm tra ở đây chỉ để không hiện khung trống cho người không có quyền.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '../../../../lib/clientApi';
import { loginHref } from '../../../../lib/communityClient';
import { formatDateTime, formatVnd } from '../../../../lib/format';
import { useApiQuery } from '../../../../lib/useApiQuery';
import { WITHDRAWAL_FILTERS, WITHDRAWAL_STATUS_LABELS, transferMemo } from '../../../../lib/withdrawals';
import Modal from '../../../../components/site/Modal';
import '../../../../components/site/withdraw.css';

const DENIED = 'Khu vực này chỉ dành cho Super Admin.';
const DECISIONS = {
  paid: { title: 'Xác nhận đã chuyển khoản', field: 'transferRef', label: 'Mã giao dịch ngân hàng', min: 3, max: 100, button: 'Lưu: đã chuyển' },
  reject: { title: 'Từ chối yêu cầu rút', field: 'adminNote', label: 'Lý do từ chối (người dùng sẽ thấy)', min: 3, max: 500, button: 'Từ chối và hoàn tiền' },
};

function Copyable({ value, label, onCopied }) {
  async function copy() {
    try { await navigator.clipboard.writeText(value); onCopied(`Đã sao chép ${label}.`); } catch { onCopied('Không sao chép tự động được. Hãy chọn và sao chép bằng tay.'); }
  }
  return <button type="button" className="text-action" onClick={copy} aria-label={`Sao chép ${label}`}>Sao chép</button>;
}

function WithdrawalCard({ item, onDecide, onCopied }) {
  const pending = item.status === 'PENDING';
  return (
    <article className="withdraw-card">
      <div className="withdraw-card-amount">
        <strong>{formatVnd(item.amount)}</strong>
        <small>{WITHDRAWAL_STATUS_LABELS[item.status] ?? item.status}</small>
        <p className="withdraw-card-meta">Gửi {formatDateTime(item.createdAt)}</p>
      </div>
      <div className="withdraw-account">
        <p><strong>{item.userId?.fullName ?? 'Người dùng'}</strong> <small>{item.userId?.email}</small></p>
        <dl>
          <dt>Ngân hàng</dt><dd>{item.bank.name}</dd>
          <dt>Số tài khoản</dt><dd><span className="mono">{item.bank.accountNumber}</span> {pending && <Copyable value={item.bank.accountNumber} label="số tài khoản" onCopied={onCopied} />}</dd>
          <dt>Chủ tài khoản</dt><dd>{item.bank.accountName}</dd>
          {pending && <><dt>Nội dung CK</dt><dd><span className="mono">{transferMemo(item)}</span> <Copyable value={transferMemo(item)} label="nội dung chuyển khoản" onCopied={onCopied} /></dd></>}
          {item.transferRef && <><dt>Mã giao dịch</dt><dd className="mono">{item.transferRef}</dd></>}
          {item.adminNote && <><dt>Lý do</dt><dd>{item.adminNote}</dd></>}
        </dl>
        {item.decidedAt && <small className="withdraw-card-meta">{item.status === 'CANCELLED' ? 'Người dùng tự hủy' : 'Xử lý'} {formatDateTime(item.decidedAt)}{item.decidedBy?.fullName ? ` · ${item.decidedBy.fullName}` : ''}</small>}
      </div>
      {pending && (
        <div className="withdraw-card-actions">
          <button type="button" className="button-dark" onClick={() => onDecide({ item, kind: 'paid' })}>Đã chuyển</button>
          <button type="button" className="quiet-button" onClick={() => onDecide({ item, kind: 'reject' })}>Từ chối</button>
        </div>
      )}
    </article>
  );
}

function DecisionDialog({ decision, onClose, onDone, onStale }) {
  const { item, kind } = decision;
  const config = DECISIONS[kind];
  const [value, setValue] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await api(`/withdrawals/admin/${item._id}/${kind}`, { method: 'POST', body: JSON.stringify({ [config.field]: value }) });
      onDone(kind === 'paid' ? `Đã ghi nhận chuyển ${formatVnd(item.amount)} cho ${item.userId?.fullName ?? 'người dùng'}.` : `Đã từ chối; ${formatVnd(item.amount)} đã về lại ví người dùng.`);
    } catch (requestError) {
      setError(requestError.message);
      // Yêu cầu đã được xử lý ở nơi khác (người dùng vừa hủy) hoặc không còn: tải lại để thẻ cũ không còn nút bấm.
      if ([404, 409].includes(requestError.status)) onStale();
    } finally { setBusy(false); }
  }
  return (
    <Modal title={config.title} busy={busy} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="dialog-copy">{kind === 'paid'
          ? `Chỉ bấm khi đã chuyển ${formatVnd(item.amount)} tới ${item.bank.name} ${item.bank.accountNumber} (${item.bank.accountName}). Hệ thống lưu tên bạn và giờ bấm.`
          : `${formatVnd(item.amount)} đang giữ sẽ được hoàn ngay vào ví của ${item.userId?.fullName ?? 'người dùng'}.`}</p>
        <div className="runner-fields">
          <label className="field-wide">{config.label}
            {kind === 'paid'
              ? <input required minLength={config.min} maxLength={config.max} placeholder="VD: FT26335123456" value={value} onChange={(event) => setValue(event.target.value)} />
              : <textarea required minLength={config.min} maxLength={config.max} value={value} onChange={(event) => setValue(event.target.value)} />}
          </label>
        </div>
        {error && <p role="alert" className="notice notice-error">{error}</p>}
        <div className="form-bottom"><button className="button-primary" disabled={busy || value.trim().length < config.min}>{busy ? 'Đang lưu…' : config.button}</button></div>
      </form>
    </Modal>
  );
}

function Queue() {
  const [status, setStatus] = useState('PENDING'), [decision, setDecision] = useState(null), [notice, setNotice] = useState('');
  const query = useApiQuery(status ? `/withdrawals/admin?status=${status}` : '/withdrawals/admin');
  const items = query.data?.withdrawals ?? [];
  return (
    <section className="organizer-panel">
      <p className="organizer-hint">Chuyển khoản trong app ngân hàng của nền tảng, đúng số tiền và tài khoản bên dưới, rồi bấm "Đã chuyển" và nhập mã giao dịch. Tiền đã bị giữ trong ví người dùng từ lúc họ gửi yêu cầu.</p>
      <div className="runner-tabs" role="group" aria-label="Lọc theo trạng thái">
        {WITHDRAWAL_FILTERS.map(([value, label]) => <button type="button" key={label} aria-pressed={status === value} onClick={() => setStatus(value)}>{label}</button>)}
      </div>
      {notice && <p role="status" className="notice">{notice}</p>}
      {query.error && <p role="alert" className="notice notice-error">{query.error.message} <button type="button" onClick={query.reload}>Thử lại</button></p>}
      {query.loading && !query.data ? <p role="status">Đang tải yêu cầu rút…</p>
        : items.length ? <div className="withdraw-queue">{items.map((item) => <WithdrawalCard key={item._id} item={item} onDecide={(next) => { setNotice(''); setDecision(next); }} onCopied={setNotice} />)}</div>
        : <p className="runner-empty">{status === 'PENDING' ? 'Không có yêu cầu nào chờ chuyển.' : 'Không có yêu cầu phù hợp.'}</p>}
      {decision && <DecisionDialog key={`${decision.item._id}-${decision.kind}`} decision={decision} onClose={() => setDecision(null)} onDone={(message) => { setDecision(null); setNotice(message); query.reload(); }} onStale={query.reload} />}
    </section>
  );
}

export default function AdminWithdrawalsPage() {
  const router = useRouter();
  const [state, setState] = useState('loading'), [error, setError] = useState('');
  const expired = () => router.replace(loginHref('/admin/withdrawals'));

  async function check() {
    setState('loading'); setError('');
    try {
      const { user } = await api('/auth/me');
      if (user.systemRole === 'SUPER_ADMIN') setState('allowed'); else { setState('denied'); setError(DENIED); }
    } catch (failure) {
      if (failure.status === 401) expired();
      else { setState('error'); setError(failure.message); }
    }
  }
  useEffect(() => {
    if (!localStorage.getItem('rf_token')) { expired(); return; }
    check();
  }, []);

  return <div className="runner-shell organizer-page">
    <div className="runner-page-heading"><div><p className="section-index">Quản trị RunFurther</p><h1>Rút tiền ví</h1></div><Link className="text-action" href="/admin">Về trang kiểm duyệt</Link></div>
    {state === 'loading' && <p role="status">Đang kiểm tra quyền…</p>}
    {error && <p className="notice notice-error" role="alert">{error}{state === 'error' && <> <button type="button" onClick={check}>Thử lại</button></>}</p>}
    {state === 'allowed' && <Queue />}
  </div>;
}
