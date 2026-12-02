'use client';
// Bình luận dưới một bài (P27): danh sách cũ trước mới sau (tải thêm theo cursor), ô viết bình luận có đếm ký tự, xóa (bình
// luận của mình, hoặc mọi bình luận nếu bài là của mình) có bước xác nhận, và báo cáo bình luận của người khác. Chữ hiện
// qua JSX nên HTML chỉ là chữ. Soát chuyên gia 30-11: nút xóa bị khóa khi đang xóa (bấm đúp chỉ gửi một lệnh), 404 khi
// xóa coi như đã xóa, lỗi xóa tách khỏi lỗi tải danh sách, focus về đúng chỗ sau mỗi thao tác.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { REPORT_REASONS } from '../../../lib/chatClient';
import { COMMENT_MAX, comments as loadComments, createComment, deleteComment, reportComment, timeAgo } from '../../../lib/postClient';

// Câu lỗi kèm số giây phải chờ khi bị giới hạn tốc độ (429).
export const errorText = failure => (failure.status === 429 && failure.retryAfter ? `${failure.message} Bạn thử lại sau ${failure.retryAfter} giây.` : failure.message);

function CommentReport({ postId, comment, onClose, onExpired }) {
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState(false);
  const boxRef = useRef(null);
  useEffect(() => { boxRef.current?.focus(); }, []);
  async function submit(event) {
    event.preventDefault();
    if (!reason || busy) return;
    setBusy(true); setError('');
    try { await reportComment(postId, comment.id, reason, ''); setDone(true); boxRef.current?.focus(); }
    catch (failure) { if (failure.status === 401) onExpired(); else setError(errorText(failure)); }
    finally { setBusy(false); }
  }
  return <div className="chat-report post-report" role="group" aria-label={'Báo cáo bình luận của ' + comment.author.displayName} tabIndex={-1} ref={boxRef}>
    {done
      ? <><p role="status">Đã gửi báo cáo. Super Admin sẽ xem bình luận này; người viết không được báo.</p>
        <button type="button" className="chat-button-ghost" aria-label="Đóng hộp báo cáo bình luận" onClick={onClose}>Đóng</button></>
      : <form onSubmit={submit}>
        <fieldset className="chat-report-reasons">
          <legend>Lý do báo cáo</legend>
          {REPORT_REASONS.map(([value, label]) => <label key={value}>
            <input type="radio" name={'comment-reason-' + comment.id} value={value} checked={reason === value} onChange={() => setReason(value)} />{label}
          </label>)}
        </fieldset>
        {error && <p className="chat-error" role="alert">{error}</p>}
        <div className="chat-invite-actions">
          <button type="submit" className="chat-button-danger" disabled={!reason || busy}>{busy ? 'Đang gửi…' : 'Gửi báo cáo'}</button>
          <button type="button" className="chat-button-ghost" onClick={onClose} disabled={busy}>Hủy</button>
        </div>
      </form>}
  </div>;
}

export default function CommentSection({ post, onCount, onExpired }) {
  const [items, setItems] = useState([]), [cursor, setCursor] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [writeError, setWriteError] = useState(null);
  const [reporting, setReporting] = useState(null), [confirming, setConfirming] = useState(null), [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState(null), [notice, setNotice] = useState('');
  const latest = useRef(0), inputRef = useRef(null), listRef = useRef(null);
  // Nút đã mở hộp xác nhận hay hộp báo cáo, để đóng hộp thì focus quay về đúng nút đó.
  const openers = useRef(new Map());
  const focusOpener = key => requestAnimationFrame(() => openers.current.get(key)?.focus());

  async function load(next) {
    const ticket = ++latest.current;
    setLoading(true); setError('');
    try {
      const data = await loadComments(post.id, next);
      if (ticket !== latest.current) return;
      setItems(current => (next ? [...current, ...data.comments.filter(item => !current.some(shown => shown.id === item.id))] : data.comments));
      setCursor(data.nextCursor);
    } catch (failure) { if (ticket === latest.current) { if (failure.status === 401) onExpired(); else setError(errorText(failure)); } }
    finally { if (ticket === latest.current) setLoading(false); }
  }
  useEffect(() => { load(null); return () => { latest.current += 1; }; }, [post.id]);

  async function submit(event) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setWriteError(null); setNotice('');
    try {
      const { comment } = await createComment(post.id, text);
      setItems(current => [...current, comment]);
      setText('');
      onCount(1);
    } catch (failure) { if (failure.status === 401) onExpired(); else setWriteError(failure); }
    finally { setBusy(false); requestAnimationFrame(() => inputRef.current?.focus()); }
  }
  async function remove(comment) {
    if (deleting) return;
    setDeleting(comment.id); setDeleteError(null);
    try {
      await deleteComment(post.id, comment.id);
      gone(comment);
    } catch (failure) {
      if (failure.status === 401) onExpired();
      // 404: bình luận đã bị xóa ở nơi khác (hay lệnh trước đã xóa xong), coi như đã xóa.
      else if (failure.status === 404) gone(comment);
      else setDeleteError({ id: comment.id, message: errorText(failure) });
    } finally { setDeleting(null); }
  }
  function gone(comment) {
    setItems(current => current.filter(item => item.id !== comment.id));
    setConfirming(null);
    onCount(-1);
    setNotice('Đã xóa bình luận.');
    listRef.current?.focus();
  }

  return <div className="post-comments">
    {error && <p className="chat-error" role="alert">{error} <button type="button" className="text-action" onClick={() => load(null)}>Tải lại bình luận</button></p>}
    {notice && <p className="chat-meta" role="status">{notice}</p>}
    {loading && !items.length && <p className="chat-meta" role="status">Đang tải bình luận…</p>}
    {items.length > 0 && <ul className="post-comment-list" aria-label="Bình luận" tabIndex={-1} ref={listRef}>
      {items.map(comment => <li key={comment.id} className="post-comment">
        <p className="post-meta"><Link className="post-author" href={'/community/' + comment.author.handle}>{comment.author.displayName}</Link> · <time dateTime={comment.createdAt}>{timeAgo(comment.createdAt)}</time></p>
        <p className="post-comment-text">{comment.text}</p>
        <div className="post-comment-actions">
          {(comment.mine || post.mine) && <button type="button" className="text-action" ref={node => openers.current.set('delete-' + comment.id, node)} aria-expanded={confirming === comment.id} onClick={() => setConfirming(comment.id)}>Xóa bình luận</button>}
          {!comment.mine && <button type="button" className="text-action" ref={node => openers.current.set('report-' + comment.id, node)} aria-expanded={reporting === comment.id} onClick={() => setReporting(reporting === comment.id ? null : comment.id)}>Báo cáo bình luận</button>}
        </div>
        {confirming === comment.id && <div className="chat-confirm" role="group" aria-label="Xác nhận xóa bình luận">
          <p>Xóa bình luận này? Bình luận sẽ mất hẳn.</p>
          <div className="chat-invite-actions">
            <button type="button" className="chat-button-danger" disabled={deleting === comment.id} onClick={() => remove(comment)}>{deleting === comment.id ? 'Đang xóa…' : 'Xác nhận xóa'}</button>
            <button type="button" className="chat-button-ghost" disabled={deleting === comment.id} onClick={() => { setConfirming(null); focusOpener('delete-' + comment.id); }}>Giữ lại</button>
          </div>
        </div>}
        {deleteError?.id === comment.id && <p className="chat-error" role="alert">{deleteError.message}</p>}
        {reporting === comment.id && <CommentReport postId={post.id} comment={comment} onExpired={onExpired} onClose={() => { setReporting(null); focusOpener('report-' + comment.id); }} />}
      </li>)}
    </ul>}
    {cursor && <button type="button" className="text-action" onClick={() => load(cursor)} disabled={loading}>Xem thêm bình luận</button>}
    <form className="post-comment-form" onSubmit={submit}>
      <textarea ref={inputRef} aria-label="Viết bình luận" aria-describedby={'comment-count-' + post.id} rows={2} maxLength={COMMENT_MAX} placeholder="Viết bình luận…" value={text} onChange={event => { setText(event.target.value); setWriteError(null); }} />
      <button className="quiet-button" disabled={!text.trim() || busy}>{busy ? 'Đang gửi…' : 'Gửi bình luận'}</button>
    </form>
    <p id={'comment-count-' + post.id} className="post-count">{text.length}/{COMMENT_MAX}</p>
    {writeError && <p className="chat-error" role="alert">{errorText(writeError)}{writeError.code === 'POST_PROFILE_REQUIRED' && <> <Link href="/account#community">Bật hồ sơ cộng đồng</Link></>}</p>}
  </div>;
}
