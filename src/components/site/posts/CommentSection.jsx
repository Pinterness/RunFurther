'use client';
// Bình luận dưới một bài (P27): danh sách cũ trước mới sau (tải thêm theo cursor), ô viết bình luận, xóa (bình luận của
// mình, hoặc mọi bình luận nếu bài là của mình) và báo cáo bình luận của người khác. Chữ hiện qua JSX nên HTML chỉ là chữ.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { REPORT_REASONS } from '../../../lib/chatClient';
import { COMMENT_MAX, comments as loadComments, createComment, deleteComment, reportComment, timeAgo } from '../../../lib/postClient';

function CommentReport({ postId, comment, onClose, onExpired }) {
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (!reason || busy) return;
    setBusy(true); setError('');
    try { await reportComment(postId, comment.id, reason, ''); setDone(true); }
    catch (failure) { if (failure.status === 401) onExpired(); else setError(failure.message); }
    finally { setBusy(false); }
  }
  if (done) return <p role="status" className="chat-meta">Đã gửi báo cáo. Super Admin sẽ xem bình luận này. <button type="button" className="text-action" onClick={onClose}>Đóng</button></p>;
  return <form className="chat-report post-report" onSubmit={submit}>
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
  </form>;
}

export default function CommentSection({ post, onCount, onExpired }) {
  const [items, setItems] = useState([]), [cursor, setCursor] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [writeError, setWriteError] = useState(null), [reporting, setReporting] = useState(null);
  const latest = useRef(0);
  const fail = (failure, set) => { if (failure.status === 401) onExpired(); else set(failure.message); };

  async function load(next) {
    const ticket = ++latest.current;
    setLoading(true); setError('');
    try {
      const data = await loadComments(post.id, next);
      if (ticket !== latest.current) return;
      setItems(current => (next ? [...current, ...data.comments.filter(item => !current.some(shown => shown.id === item.id))] : data.comments));
      setCursor(data.nextCursor);
    } catch (failure) { if (ticket === latest.current) fail(failure, setError); }
    finally { if (ticket === latest.current) setLoading(false); }
  }
  useEffect(() => { load(null); return () => { latest.current += 1; }; }, [post.id]);

  async function submit(event) {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true); setWriteError(null);
    try {
      const { comment } = await createComment(post.id, text);
      setItems(current => [...current, comment]);
      setText('');
      onCount(1);
    } catch (failure) { if (failure.status === 401) onExpired(); else setWriteError(failure); }
    finally { setBusy(false); }
  }
  async function remove(comment) {
    try { await deleteComment(post.id, comment.id); setItems(current => current.filter(item => item.id !== comment.id)); onCount(-1); }
    catch (failure) { fail(failure, setError); }
  }

  return <div className="post-comments">
    {error && <p className="chat-error" role="alert">{error} <button type="button" className="text-action" onClick={() => load(null)}>Thử lại</button></p>}
    {loading && !items.length && <p className="chat-meta" role="status">Đang tải bình luận…</p>}
    {items.length > 0 && <ul className="post-comment-list">
      {items.map(comment => <li key={comment.id} className="post-comment">
        <p className="post-meta"><Link className="post-author" href={'/community/' + comment.author.handle}>{comment.author.displayName}</Link> · <time dateTime={comment.createdAt}>{timeAgo(comment.createdAt)}</time></p>
        <p className="post-comment-text">{comment.text}</p>
        <div className="post-comment-actions">
          {(comment.mine || post.mine) && <button type="button" className="text-action" onClick={() => remove(comment)}>Xóa bình luận</button>}
          {!comment.mine && <button type="button" className="text-action" aria-expanded={reporting === comment.id} onClick={() => setReporting(reporting === comment.id ? null : comment.id)}>Báo cáo bình luận</button>}
        </div>
        {reporting === comment.id && <CommentReport postId={post.id} comment={comment} onClose={() => setReporting(null)} onExpired={onExpired} />}
      </li>)}
    </ul>}
    {cursor && <button type="button" className="text-action" onClick={() => load(cursor)} disabled={loading}>Xem thêm bình luận</button>}
    <form className="post-comment-form" onSubmit={submit}>
      <textarea aria-label="Viết bình luận" rows={2} maxLength={COMMENT_MAX} placeholder="Viết bình luận…" value={text} onChange={event => setText(event.target.value)} />
      <button className="quiet-button" disabled={!text.trim() || busy}>{busy ? 'Đang gửi…' : 'Gửi bình luận'}</button>
    </form>
    {writeError && <p className="chat-error" role="alert">{writeError.message}{writeError.code === 'POST_PROFILE_REQUIRED' && <> <Link href="/account#community">Bật hồ sơ cộng đồng</Link></>}</p>}
  </div>;
}
