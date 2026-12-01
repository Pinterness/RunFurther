// Tiêu đề tab trình duyệt cho /admin/posts. Trang là client component nên không xuất metadata được; layout này là
// server component và chỉ bọc children.
export const metadata = { title: 'Báo cáo bài đăng' };

export default function AdminPostsLayout({ children }) {
  return children;
}
