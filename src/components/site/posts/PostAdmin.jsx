'use client';
// Hàng chờ báo cáo bài đăng cho Super Admin (P21), cùng cách với ChatAdmin: bản chụp bài bị báo cáo, tên hai bên, lý do
// và ghi chú; "Bỏ qua", "Ẩn bài" hay "Khóa người đăng" (khóa có bước xác nhận). Báo cáo đã khóa có "Bỏ khóa" khi khóa
// hiện tại đúng là của báo cáo đó. Không có email hay id người dùng nào, vì API không trả.
import { useEffect, useRef, useState } from 'react';
import RunnerAvatar from '../RunnerAvatar';
import { REPORT_REASONS } from '../../../lib/chatClient';
import * as posts from '../../../lib/postClient';
import { handleTabKeys } from '../../../lib/tabKeys';
import '../chat/chat.css';
import './posts.css';

const TABS = [['OPEN', 'Đang chờ'], ['HIDDEN', 'Đã ẩn bài'], ['LOCKED', 'Đã khóa'], ['DISMISSED', 'Đã bỏ qua']];
const REASON = Object.fromEntries(REPORT_REASONS);
const when = iso => new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

export default function PostAdmin({ onExpired, onForbidden }) {
  const [status, setStatus] = useState('OPEN');
  const [reports, setReports] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(null), [busy, setBusy] = useState(false);
  const latest = useRef(0), confirmRef = useRef(null), panelRef = useRef(null), statusRef = useRef(status);
  statusRef.current = status;

  function fail(failure) {
    if (failure.status === 401) onExpired();
    else if (failure.status === 403) onForbidden();
    else setError(failure.message);
  }
  async function load(which = status, keep = false) {
    const ticket = ++latest.current;
    if (!keep) setReports(null);
    setError('');
    try {
      const data = await posts.adminReports(which);
      if (ticket === latest.current) setReports(data.reports);
    } catch (failure) { if (ticket === latest.current) fail(failure); }
  }
  useEffect(() => { load(status); }, [status]);

  async function act(run, message) {
    setBusy(true); setError(''); setNotice('');
    // Nút vừa bấm biến mất cùng báo cáo, nên đưa focus về khung danh sách thay vì để rơi về đầu trang.
    try { await run(); setConfirming(null); setNotice(message); panelRef.current?.focus(); await load(statusRef.current, true); }
    catch (failure) {
      // Báo cáo đã được admin khác xử lý (409) hay không còn (404): tải lại hàng chờ để bỏ báo cáo cũ và nút của nó.
      if (failure.status === 409 || failure.status === 404) {
        setConfirming(null);
        await load(statusRef.current, true);
        setError(failure.message);
        panelRef.current?.focus();
      } else fail(failure);
    }
    finally { setBusy(false); }
  }
  function choose(key) { setNotice(''); setError(''); setStatus(key); }
  function askLock(report) { setConfirming(report.id); requestAnimationFrame(() => confirmRef.current?.focus()); }

  let body;
  if (!reports) body = error ? null : <p className="chat-state" role="status">Đang tải báo cáo…</p>;
  else if (!reports.length) body = <p className="chat-state">{status === 'OPEN' ? 'Không có báo cáo nào đang chờ.' : 'Chưa có báo cáo nào ở mục này.'}</p>;
  else body = <ul className="chat-admin-list">
    {reports.map(report => <li key={report.id} className="chat-admin-item">
      <div className="chat-admin-people">
        <span aria-hidden="true"><RunnerAvatar name={report.reporter.displayName} theme={report.reporter.avatarTheme} src={report.reporter.avatarUrl} /></span>
        <span><strong>{report.reporter.displayName}</strong> báo cáo {report.comment ? 'bình luận' : 'bài'} của <strong>{report.reported.displayName}</strong></span>
        <span className="chat-meta">{when(report.createdAt)}</span>
      </div>
      <p><span className="chat-admin-reason">{REASON[report.reason] || report.reason}</span>{report.note && <> · {report.note}</>}</p>
      <blockquote className="chat-report-quote">{(report.comment ?? report.post).text}</blockquote>
      <div className="post-admin-state">
        <span className="chat-meta">{report.comment ? 'Bình luận viết lúc' : 'Đăng lúc'} {when((report.comment ?? report.post).postedAt)}</span>
        {report.comment && <span className="post-admin-tag">Bình luận</span>}
        {report.comment?.deleted && <span className="post-admin-tag">Bình luận đã bị xóa</span>}
        {report.comment && !report.comment.deleted && report.comment.hidden && <span className="post-admin-tag">Bình luận đang ẩn</span>}
        {report.post.deleted && <span className="post-admin-tag">Tác giả đã xóa bài</span>}
        {!report.post.deleted && report.post.hidden && <span className="post-admin-tag">Bài đang ẩn</span>}
      </div>
      {report.status === 'OPEN' && (confirming === report.id
        ? <div className="chat-confirm" role="group" aria-labelledby={'post-lock-q-' + report.id} tabIndex={-1} ref={confirmRef}>
          <p id={'post-lock-q-' + report.id}>Khóa {report.reported.displayName}? {report.comment ? 'Bình luận' : 'Bài'} bị ẩn, người này không đăng bài, thích bài hay nhắn tin được nữa, nhưng vẫn mua vé và dùng ví. Bạn bỏ khóa được ở mục "Đã khóa".</p>
          <div className="chat-invite-actions">
            <button type="button" className="chat-button-danger" disabled={busy} onClick={() => act(() => posts.resolveReport(report.id, 'LOCK'), `Đã khóa ${report.reported.displayName} và ẩn ${report.comment ? 'bình luận' : 'bài'}.`)}>Xác nhận khóa</button>
            <button type="button" className="chat-button-ghost" onClick={() => setConfirming(null)}>Không khóa</button>
          </div>
        </div>
        : <div className="chat-invite-actions">
          <button type="button" className="chat-button-ghost" disabled={busy} onClick={() => act(() => posts.resolveReport(report.id, 'DISMISS'), 'Đã bỏ qua báo cáo.')}>Bỏ qua</button>
          <button type="button" className="chat-button-ghost" disabled={busy} onClick={() => act(() => posts.resolveReport(report.id, 'HIDE'), report.comment ? 'Đã ẩn bình luận.' : 'Đã ẩn bài khỏi bảng tin.')}>{report.comment ? 'Ẩn bình luận' : 'Ẩn bài'}</button>
          <button type="button" className="chat-button-danger" disabled={busy} onClick={() => askLock(report)}>Khóa người đăng</button>
        </div>)}
      {report.status === 'LOCKED' && (report.reported.locked
        ? <button type="button" className="chat-button-ghost" disabled={busy} onClick={() => act(() => posts.unlockMember(report.id), `Đã bỏ khóa ${report.reported.displayName}.`)}>Bỏ khóa</button>
        : <p className="chat-meta">Không còn khóa từ báo cáo này.</p>)}
    </li>)}
  </ul>;

  return <section className="chat-panel chat-admin" aria-labelledby="post-admin-title">
    <div className="chat-admin-head">
      <h2 id="post-admin-title">Báo cáo bài đăng</h2>
      <p>Bản chụp bài được lưu lúc báo cáo, nên bài đã bị tác giả xóa vẫn xử lý được.</p>
    </div>
    <div className="chat-tabs" role="tablist" aria-label="Trạng thái báo cáo bài" onKeyDown={event => handleTabKeys(event, TABS.map(([key]) => key), status, choose)}>
      {TABS.map(([key, label]) => <button key={key} id={'post-report-tab-' + key} data-tab={key} type="button" role="tab" className="chat-tab" aria-selected={status === key} tabIndex={status === key ? 0 : -1} aria-controls="post-report-panel" onClick={() => choose(key)}>{label}</button>)}
    </div>
    <div id="post-report-panel" className="chat-admin-body" role="tabpanel" aria-labelledby={'post-report-tab-' + status} tabIndex={-1} ref={panelRef}>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {body}
    </div>
  </section>;
}
