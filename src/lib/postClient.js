// Gọi API bài đăng cộng đồng (P20) từ trình duyệt. Mọi lệnh đi qua api() để lỗi 401 tự đăng xuất như các trang khác.
import { api } from './clientApi';

export const POST_MAX = 500;
const send = (path, method, body) => api(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const page = cursor => (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
const one = id => '/posts/' + encodeURIComponent(id);

export const feed = cursor => api('/posts' + page(cursor));
export const postsBy = (handle, cursor) => api('/posts/by/' + encodeURIComponent(handle) + page(cursor));
// P27: bảng tin "Đang theo dõi" và diễn đàn của một giải.
export const followingFeed = cursor => api('/posts?feed=following' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
export const forum = (eventId, cursor) => api('/posts?eventId=' + encodeURIComponent(eventId) + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''));
export const createPost = (text, eventId, imageData) => send('/posts', 'POST', { text, eventId, imageData });
// P27: bình luận và theo dõi.
export const COMMENT_MAX = 300;
export const comments = (postId, cursor) => api(one(postId) + '/comments' + page(cursor));
export const createComment = (postId, text) => send(one(postId) + '/comments', 'POST', { text });
export const deleteComment = (postId, id) => send(one(postId) + '/comments/' + encodeURIComponent(id), 'DELETE');
export const reportComment = (postId, id, reason, note) => send(one(postId) + '/comments/' + encodeURIComponent(id) + '/report', 'POST', { reason, note });
const follows = handle => '/posts/follows/' + encodeURIComponent(handle);
export const followState = handle => api(follows(handle));
export const follow = handle => send(follows(handle), 'PUT');
export const unfollow = handle => send(follows(handle), 'DELETE');
export const deletePost = id => send(one(id), 'DELETE');
export const likePost = id => send(one(id) + '/like', 'PUT');
export const unlikePost = id => send(one(id) + '/like', 'DELETE');
export const reportPost = (id, reason, note) => send(one(id) + '/report', 'POST', { reason, note });
// Phần của Super Admin.
export const adminReports = status => api('/posts/admin/reports?status=' + encodeURIComponent(status));
export const resolveReport = (id, action) => send('/posts/admin/reports/' + encodeURIComponent(id) + '/resolve', 'POST', { action });
export const unlockMember = id => send('/posts/admin/reports/' + encodeURIComponent(id) + '/unlock', 'POST');

const MINUTE = 60 * 1000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/**
 * Thời gian tương đối tiếng Việt: "vừa xong", "5 phút trước", "3 giờ trước", "2 ngày trước"; quá 7 ngày thì ghi ngày.
 * @param {string} iso Thời điểm đăng.
 * @param {number} [now]
 * @returns {string}
 */
export function timeAgo(iso, now = Date.now()) {
  const diff = Math.max(0, now - new Date(iso).getTime());
  if (diff < MINUTE) return 'vừa xong';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} phút trước`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} giờ trước`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)} ngày trước`;
  return new Date(iso).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
}
