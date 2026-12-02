'use client';
// Hộp "Báo cáo bài" dưới một bài (P21), cùng cách với báo cáo tin nhắn: chọn lý do, ghi chú tùy chọn tối đa 500 ký tự.
// Báo cáo lại cùng bài thì server trả báo cáo cũ, nên với người dùng kết quả vẫn là "đã gửi báo cáo".
import { useEffect, useRef, useState } from 'react';
import { REPORT_REASONS } from '../../../lib/chatClient';
import { reportPost } from '../../../lib/postClient';

const NOTE_MAX = 500;

export default function PostReportForm({ post, onClose, onExpired }) {
  const [reason, setReason] = useState(''), [note, setNote] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState(false);
  const boxRef = useRef(null);
  useEffect(() => { boxRef.current?.focus(); }, []);

  async function submit(event) {
    event.preventDefault();
    if (!reason || busy) return;
    setBusy(true); setError('');
    try {
      await reportPost(post.id, reason, note.trim());
      setDone(true);
    } catch (failure) {
      if (failure.status === 401) { onExpired(); return; }
      setError(failure.message);
    } finally { setBusy(false); }
  }

  return <div className="chat-report post-report" role="group" aria-labelledby={'post-report-' + post.id} tabIndex={-1} ref={boxRef}>
    <p id={'post-report-' + post.id} className="chat-report-title">Báo cáo bài của {post.author.displayName}</p>
    {done
      ? <><p role="status">Đã gửi báo cáo. Super Admin sẽ xem bài này; người đăng không được báo.</p>
        <button type="button" className="chat-button-ghost" onClick={onClose}>Đóng</button></>
      : <form onSubmit={submit}>
        <fieldset className="chat-report-reasons">
          <legend>Lý do</legend>
          {REPORT_REASONS.map(([value, label]) => <label key={value}>
            <input type="radio" name={'post-reason-' + post.id} value={value} checked={reason === value} onChange={() => setReason(value)} />{label}
          </label>)}
        </fieldset>
        <label htmlFor={'post-note-' + post.id}>Ghi chú thêm (không bắt buộc)</label>
        <textarea id={'post-note-' + post.id} rows={2} maxLength={NOTE_MAX} value={note} onChange={event => setNote(event.target.value)} />
        {error && <p className="chat-error" role="alert">{error}</p>}
        <div className="chat-invite-actions">
          <button type="submit" className="chat-button-danger" disabled={!reason || busy}>{busy ? 'Đang gửi…' : 'Gửi báo cáo'}</button>
          <button type="button" className="chat-button-ghost" onClick={onClose} disabled={busy}>Hủy</button>
        </div>
      </form>}
  </div>;
}
