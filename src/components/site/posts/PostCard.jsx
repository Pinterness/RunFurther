'use client';
// Một bài trên bảng tin (P21). Mọi chữ hiện qua JSX nên HTML trong bài chỉ là chữ. Nút thích đổi ngay trên màn hình
// (cập nhật lạc quan) rồi lấy số đúng từ server; lỗi thì trả lại như cũ. Bài của mình có "Xóa" kèm bước xác nhận, bài của
// người khác có "Báo cáo". P27: "Bình luận (n)" mở khung bình luận; bài trong diễn đàn giải có nhãn "Đã đăng ký" khi
// tác giả đang có vé giải đó.
import { useRef, useState } from 'react';
import Link from 'next/link';
import RunnerAvatar from '../RunnerAvatar';
import '../content-image.css';
import PostReportForm from './PostReportForm';
import CommentSection, { errorText } from './CommentSection';
import { deletePost, likePost, timeAgo, unlikePost } from '../../../lib/postClient';

export default function PostCard({ post, onChange, onRemove, onExpired }) {
  const [mode, setMode] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [showComments, setShowComments] = useState(false);
  const deleteRef = useRef(null), reportRef = useRef(null);
  const close = ref => { setMode(null); requestAnimationFrame(() => ref.current?.focus()); };
  const commentCount = post.commentCount ?? 0;
  // 404: bài đã bị xóa ở tab khác hay vừa bị Super Admin ẩn, nên bỏ thẻ khỏi danh sách thay vì để nút bấm lỗi mãi.
  const fail = failure => {
    if (failure.status === 401) onExpired();
    else if (failure.status === 404) onRemove(post.id);
    else setError(errorText(failure));
  };

  async function toggleLike() {
    if (busy) return;
    const before = post, liked = !post.likedByMe;
    setBusy(true); setError('');
    onChange({ ...post, likedByMe: liked, likeCount: Math.max(0, post.likeCount + (liked ? 1 : -1)) });
    try {
      const result = await (liked ? likePost(post.id) : unlikePost(post.id));
      setError('');
      // Bỏ thích bài không còn thấy được thì server không trả số lượt thích; giữ số đang hiện.
      onChange(current => ({ ...current, likedByMe: result.liked, likeCount: result.likeCount ?? current.likeCount }));
    } catch (failure) { onChange(before); fail(failure); }
    finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true); setError('');
    try { await deletePost(post.id); onRemove(post.id, { deleted: true }); }
    catch (failure) { fail(failure); setBusy(false); }
  }

  const name = post.author.displayName;
  return <article className="post-card" aria-labelledby={'post-by-' + post.id}>
    <header className="post-head">
      <span aria-hidden="true"><RunnerAvatar name={name} theme={post.author.avatarTheme} src={post.author.avatarUrl} /></span>
      <div>
        <Link id={'post-by-' + post.id} className="post-author" href={'/community/' + post.author.handle}>{name}</Link>
        <p className="post-meta">@{post.author.handle} · <time dateTime={post.createdAt}>{timeAgo(post.createdAt)}</time>{post.registered && <> · <span className="post-admin-tag">Đã đăng ký</span></>}</p>
      </div>
    </header>
    <p className="post-text">{post.text}</p>
    {post.imageUrl && <img className="post-attached-image" src={post.imageUrl} alt="Ảnh đính kèm bài viết" loading="lazy" referrerPolicy="no-referrer" />}
    <div className="post-actions">
      <button type="button" className="post-action" aria-pressed={post.likedByMe} aria-label={`Thích bài của ${name}, ${post.likeCount} lượt thích`} disabled={busy} onClick={toggleLike}>
        <span aria-hidden="true">{post.likedByMe ? '♥' : '♡'}</span> Thích · {post.likeCount}
      </button>
      <button type="button" className="post-action" aria-expanded={showComments} aria-controls={'comments-' + post.id} onClick={() => setShowComments(!showComments)}>Bình luận ({commentCount})</button>
      {!post.mine && <button type="button" className="post-action" ref={reportRef} aria-expanded={mode === 'report'} onClick={() => setMode(mode === 'report' ? null : 'report')}>Báo cáo</button>}
      {post.mine && <button type="button" className="post-action" ref={deleteRef} onClick={() => setMode('delete')} disabled={busy}>Xóa</button>}
    </div>
    {error && <p className="chat-error" role="alert">{error}</p>}
    {mode === 'delete' && <div className="chat-confirm" role="group" aria-label="Xác nhận xóa bài">
      <p>Xóa bài này? Bài, bình luận và lượt thích sẽ mất hẳn.</p>
      <div className="chat-invite-actions">
        <button type="button" className="chat-button-danger" disabled={busy} onClick={remove}>Xóa bài</button>
        <button type="button" className="chat-button-ghost" disabled={busy} onClick={() => close(deleteRef)}>Giữ lại</button>
      </div>
    </div>}
    {mode === 'report' && <PostReportForm post={post} onClose={() => close(reportRef)} onExpired={onExpired} />}
    {showComments && <div id={'comments-' + post.id}>
      <CommentSection post={post} onExpired={onExpired} onCount={delta => onChange(current => ({ ...current, commentCount: Math.max(0, (current.commentCount ?? 0) + delta) }))} />
    </div>}
  </article>;
}
