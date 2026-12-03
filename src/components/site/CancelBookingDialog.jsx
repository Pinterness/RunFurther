'use client';
import { useEffect, useState } from 'react';
import Modal from './Modal';
import { api } from '../../lib/clientApi';
import { formatDateTime, formatVnd } from '../../lib/format';
import { CANCEL_DEADLINE_DAYS } from '../../lib/cancellationPolicy.cjs';

// Hộp xác nhận hủy (P24). Mở ra thì hỏi server xem trước (GET /bookings/:id/cancel-preview), nên số tiền hiện ở đây
// đúng bằng số tiền sẽ được hoàn: cùng một hàm tính ở server cho cả xem trước và hủy thật.
// kind: 'PAID' (vé đã trả, hoàn vào ví) hoặc 'HOLD' (đơn giữ chỗ, chỉ nhả suất). Gửi kèm expectedStatus để server từ
// chối nếu đơn vừa đổi trạng thái (ví dụ đơn giữ chỗ vừa được thanh toán ở tab khác).
export default function CancelBookingDialog({ bookingId, kind, eventName, onClose, onDone }) {
  const [preview, setPreview] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api('/bookings/' + bookingId + '/cancel-preview')
      .then(data => { if (active) setPreview(data); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [bookingId]);

  async function confirm() {
    setBusy(true); setError('');
    try {
      const result = await api('/bookings/' + bookingId + '/cancel', { method: 'POST', body: JSON.stringify({ expectedStatus: kind }) });
      onDone(result);
    } catch (err) { setError(err.message); setBusy(false); }
  }

  const title = kind === 'HOLD' ? 'Hủy đơn giữ chỗ' : 'Hủy vé và hoàn tiền';
  return <Modal title={title} onClose={onClose} busy={busy}>
    <div className="cancel-sheet">
      <p className="cancel-event">{eventName || 'Giải chạy'}</p>
      {!preview && !error && <p className="dialog-copy" role="status">Đang tính số tiền hoàn...</p>}
      {preview && !preview.eligible && <p className="cancel-blocked" role="alert">{preview.message}{preview.deadline ? ` Hạn tự hủy là ${formatDateTime(preview.deadline)}.` : ''}</p>}
      {preview?.eligible && kind === 'HOLD' && <p className="dialog-copy">Đơn giữ chỗ sẽ bị hủy và suất được trả lại ngay, bạn có thể chọn lại cự ly khác. Bạn chưa trả tiền cho đơn này nên không có khoản hoàn.</p>}
      {preview?.eligible && kind === 'PAID' && <RefundBreakdown preview={preview} />}
      {error && <p className="cancel-blocked" role="alert">{error}</p>}
      <div className="dialog-actions">
        {preview?.eligible && <button type="button" className="button-danger cancel-confirm" onClick={confirm} disabled={busy}>
          {busy ? 'Đang hủy...' : kind === 'HOLD' ? 'Hủy giữ chỗ' : `Hủy vé và nhận ${formatVnd(preview.amount)}`}
        </button>}
        <button type="button" className="text-action" onClick={onClose} disabled={busy}>{kind === 'HOLD' ? 'Giữ đơn' : 'Giữ vé'}</button>
      </div>
    </div>
  </Modal>;
}

// Phiếu hoàn tiền: các dòng cộng trừ ra đúng số hoàn vào ví, rồi tới phần chỉ dùng mua vé và điểm.
function RefundBreakdown({ preview }) {
  const free = preview.amount - preview.lockedAmount;
  return <>
    <dl className="refund-slip">
      <div><dt>Bạn đã trả</dt><dd>{formatVnd(preview.paidAmount)}</dd></div>
      {preview.pointsShortfallDeducted > 0 && <div className="refund-minus"><dt>Trừ điểm thưởng của vé đã tiêu ({preview.pointsShortfallDeducted / 1000} điểm × 1.000đ)</dt><dd>−{formatVnd(preview.pointsShortfallDeducted)}</dd></div>}
      <div className="refund-total"><dt>Hoàn vào ví RunFurther</dt><dd>{formatVnd(preview.amount)}</dd></div>
    </dl>
    {preview.lockedAmount > 0 && <p className="refund-locked">
      <strong>{formatVnd(preview.lockedAmount)} chỉ dùng để mua vé giải chạy.</strong> Vé này trả bằng chuyển khoản nên tiền đang ở tài khoản của chủ giải; khoản hoàn không rút về ngân hàng và không dùng trên marketplace được.{free > 0 ? ` Phần còn lại ${formatVnd(free)} dùng như tiền ví bình thường.` : ''}
    </p>}
    <ul className="refund-notes">
      {preview.pointsReturned > 0 && <li>Trả lại {preview.pointsReturned} RunPoints bạn đã dùng cho vé.</li>}
      {preview.pointsRevoked > 0 && <li>Thu lại {preview.pointsRevoked} RunPoints được thưởng khi mua vé.</li>}
      <li>{preview.eventCancelled ? 'Giải đã bị hủy nên được hoàn đủ, không tính hạn hủy.' : `Hạn tự hủy: ${formatDateTime(preview.deadline)} (${CANCEL_DEADLINE_DAYS} ngày trước ngày chạy).`}</li>
      <li>Không hoàn tác được: vé, số BIB và mã QR bị hủy ngay.</li>
    </ul>
  </>;
}
