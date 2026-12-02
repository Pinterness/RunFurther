'use client';
import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../../../lib/clientApi';
import { formatDate, formatDateTime, formatVnd } from '../../../../../lib/format';
import '../../../../../components/site/receipt.css';

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const KINDS = { booking: { title: 'Biên lai thanh toán vé', back: '/account', backLabel: 'Vé của tôi' }, topup: { title: 'Biên lai nạp ví', back: '/account/wallet', backLabel: 'Ví của tôi' } };
const METHODS = { VIETQR: 'Chuyển khoản VietQR', WALLET: 'Ví RunFurther', RUNPOINTS: 'RunPoints', BANK_TRANSFER: 'Chuyển khoản ngân hàng' };
const SOURCES = { SEPAY: 'tự xác nhận qua SePay', MANUAL: 'xác nhận tay' };

function Fact({ label, value }) {
  if (value === undefined || value === null || value === '') return null;
  return <div><dt>{label}</dt><dd>{value}</dd></div>;
}

// Biên lai in được của đơn vé đã trả hoặc lệnh nạp ví đã duyệt. Chỉ chủ đơn xem được: API trả 404 cho người khác.
// In hoặc lưu PDF bằng hộp thoại in của trình duyệt (window.print), CSS @media print đặt khổ A4 dọc.
export default function ReceiptPage({ params }) {
  const { kind, id } = use(params);
  const [state, setState] = useState({ phase: 'loading' });
  const config = KINDS[kind];

  useEffect(() => {
    let active = true;
    async function load() {
      if (!config || !OBJECT_ID.test(id)) { setState({ phase: 'blocked' }); return; }
      if (!localStorage.getItem('rf_token')) { setState({ phase: 'guest' }); return; }
      try {
        const { receipt } = await api(`/wallet/receipts/${kind}/${id}`);
        if (active) setState({ phase: 'ready', receipt });
      } catch (error) {
        if (!active) return;
        if (error.status === 401) setState({ phase: 'guest' });
        else if (error.status === 404) setState({ phase: 'blocked' });
        else setState({ phase: 'error', message: error.message });
      }
    }
    load();
    return () => { active = false; };
  }, [kind, id, config]);

  const { phase, receipt } = state;
  // Tên tab cũng là tên file gợi ý khi chọn "Lưu dưới dạng PDF".
  useEffect(() => {
    if (phase === 'ready') document.title = `${config.title} ${receipt.receiptNo} · RunFurther`;
  }, [phase, receipt, config]);

  const back = config ?? KINDS.booking;
  if (phase === 'loading') return <div className="runner-shell" role="status">Đang tải biên lai...</div>;
  if (phase === 'guest') {
    const next = encodeURIComponent(`/receipts/${kind}/${id}`);
    return <div className="runner-shell receipt-message"><h1>Đăng nhập để xem biên lai</h1><p>Biên lai chỉ mở được bằng tài khoản đã thanh toán.</p><Link className="button-primary" href={'/login?next=' + next}>Đăng nhập</Link></div>;
  }
  if (phase === 'blocked') return <div className="runner-shell receipt-message"><h1>Không xem được biên lai này</h1><p>Biên lai chỉ có cho đơn vé đã thanh toán và lệnh nạp ví đã được xác nhận, và chỉ chủ đơn mở được. Hãy mở từ Vé của tôi hoặc Ví của tôi.</p><Link className="button-dark" href={back.back}>Về {back.backLabel}</Link></div>;
  if (phase === 'error') return <div className="runner-shell receipt-message"><h1>Chưa tải được biên lai</h1><p role="alert" className="notice notice-error">{state.message}</p><Link className="button-dark" href={back.back}>Về {back.backLabel}</Link></div>;

  const method = [METHODS[receipt.paymentMethod] ?? receipt.paymentMethod, SOURCES[receipt.confirmationSource]].filter(Boolean).join(', ');
  const place = [receipt.event?.venue, receipt.event?.city].filter(Boolean).join(', ');
  return <div className="receipt-page">
    <div className="receipt-toolbar">
      <Link className="text-action" href={config.back}>← {config.backLabel}</Link>
      <button type="button" className="button-dark" onClick={() => window.print()}>In / Lưu PDF</button>
    </div>
    <p className="receipt-tip">Trong hộp thoại in, chọn "Lưu dưới dạng PDF" (Save as PDF), khổ A4 dọc.</p>
    <article className="receipt-sheet" aria-label={config.title}>
      <header className="receipt-head">
        <span className="receipt-brand">runfurther<span>.</span></span>
        <div><h1>{config.title}</h1><p className="receipt-no">Số {receipt.receiptNo}</p></div>
      </header>
      <dl className="receipt-facts">
        <Fact label="Ngày giờ thanh toán" value={formatDateTime(receipt.issuedAt)} />
        <Fact label="Người mua" value={receipt.buyer.fullName} />
        <Fact label="Email" value={receipt.buyer.email} />
        <Fact label="Phương thức" value={method} />
        <Fact label="Mã giao dịch ngân hàng" value={receipt.bankReference} />
        <Fact label="Mã đơn" value={receipt.orderCode} />
      </dl>
      {receipt.kind === 'booking' && <section className="receipt-race" aria-label="Thông tin giải">
        <p className="receipt-race-name">{receipt.event.name}</p>
        <p>{[receipt.category.name, receipt.event.raceDate ? formatDate(receipt.event.raceDate) : '', place].filter(Boolean).join(' · ')}</p>
        <p>Vận động viên: <strong>{receipt.runnerName}</strong></p>
      </section>}
      <table className="receipt-lines">
        <thead><tr><th scope="col">Nội dung</th><th scope="col">Số tiền</th></tr></thead>
        <tbody>{receipt.lines.map((line) => <tr key={line.label}><td>{line.label}</td><td>{formatVnd(line.amount)}</td></tr>)}</tbody>
        <tfoot>
          {receipt.pointsDiscount > 0 && <>
            <tr><th scope="row">Tạm tính</th><td>{formatVnd(receipt.subtotal)}</td></tr>
            <tr><th scope="row">Giảm giá RunPoints</th><td>−{formatVnd(receipt.pointsDiscount)}</td></tr>
          </>}
          <tr className="receipt-total"><th scope="row">Đã thanh toán</th><td>{formatVnd(receipt.total)}</td></tr>
        </tfoot>
      </table>
      <footer className="receipt-foot">
        <p>Biên lai xác nhận khoản thanh toán trên RunFurther, không thay thế hóa đơn giá trị gia tăng (VAT).</p>
        <p>In từ {typeof window === 'undefined' ? 'RunFurther' : window.location.host} · {formatDateTime(new Date())}</p>
      </footer>
    </article>
  </div>;
}
