'use client';
// Danh sách bài (P21, P27): bài của một hồ sơ khi có `handle`, diễn đàn của một giải khi có `eventId`, bảng tin
// "Đang theo dõi" khi `following`, còn lại là bảng tin chung. Tải 20 bài mỗi lần theo cursor của
// API; bài mới đăng (từ ô viết bài) chèn lên đầu và không bị lặp khi tải thêm. Lần tải cũ về muộn thì bỏ qua.
import { useEffect, useRef, useState } from 'react';
import PostCard from './PostCard';
import { feed, followingFeed, forum, postsBy } from '../../../lib/postClient';
import '../chat/chat.css';
import './posts.css';

export default function PostFeed({ handle, eventId, following = false, composer, onExpired, emptyText = 'Chưa có bài nào. Bạn viết bài đầu tiên nhé.' }) {
  const [posts, setPosts] = useState([]), [cursor, setCursor] = useState(null), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const latest = useRef(0);
  // Bài vừa đăng ở trang này. Trang đầu có thể về sau lúc đăng nhưng được dựng trước đó, nên khi thay danh sách vẫn giữ
  // các bài này ở đầu thay vì để danh sách cũ đè mất.
  const addedIds = useRef(new Set());

  async function load(next) {
    const ticket = ++latest.current;
    setLoading(true); setError('');
    try {
      const data = await (handle ? postsBy(handle, next) : eventId ? forum(eventId, next) : following ? followingFeed(next) : feed(next));
      if (ticket !== latest.current) return;
      const fresh = item => !data.posts.some(shown => shown.id === item.id);
      setPosts(current => (next
        ? [...current, ...data.posts.filter(item => !current.some(shown => shown.id === item.id))]
        : [...current.filter(item => addedIds.current.has(item.id) && fresh(item)), ...data.posts]));
      setCursor(data.nextCursor);
    } catch (failure) {
      if (ticket !== latest.current) return;
      if (failure.status === 401) onExpired(); else setError(failure.message);
    } finally { if (ticket === latest.current) setLoading(false); }
  }
  useEffect(() => { addedIds.current = new Set(); load(null); return () => { latest.current += 1; }; }, [handle, eventId, following]);

  // update: bài mới, hoặc hàm nhận bản bài mới nhất trong danh sách. Dạng hàm để một thao tác về muộn (ví dụ gửi bình
  // luận) không ghi đè thay đổi xảy ra trong lúc chờ (ví dụ vừa bấm thích).
  const change = (id, update) => setPosts(current => current.map(item => (item.id === id ? (typeof update === 'function' ? update(item) : update) : item)));
  const [notice, setNotice] = useState('');
  const feedRef = useRef(null);
  // Xóa bài của mình: báo "Đã xóa bài." và đưa focus về khung danh sách, không để focus rơi về đầu trang.
  const remove = (id, { deleted = false } = {}) => {
    setPosts(current => current.filter(item => item.id !== id));
    if (deleted) { setNotice('Đã xóa bài.'); requestAnimationFrame(() => feedRef.current?.focus()); }
  };
  const added = post => { addedIds.current.add(post.id); setPosts(current => [post, ...current.filter(item => item.id !== post.id)]); };

  return <div className="post-feed-wrap">
    {composer?.(added)}
    {error && <div role="alert" className="notice notice-error">{error} <button type="button" className="text-action" onClick={() => load(posts.length ? cursor : null)}>Thử lại</button></div>}
    {loading && !posts.length && <p className="post-state" role="status">Đang tải bài viết…</p>}
    {!loading && !error && !posts.length && <p className="post-state">{emptyText}</p>}
    {notice && <p className="post-state" role="status">{notice}</p>}
    {posts.length > 0 && <div role="feed" aria-busy={loading} className="post-feed" tabIndex={-1} ref={feedRef}>
      {posts.map(post => <PostCard key={post.id} post={post} onChange={update => change(post.id, update)} onRemove={remove} onExpired={onExpired} />)}
    </div>}
    {cursor && <div className="community-more"><button type="button" className="quiet-button" onClick={() => load(cursor)} disabled={loading}>{loading ? 'Đang tải…' : 'Xem thêm bài'}</button></div>}
  </div>;
}
