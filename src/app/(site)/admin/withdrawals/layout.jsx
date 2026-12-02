// Tiêu đề tab trình duyệt cho /admin/withdrawals. Trang là client component nên không xuất metadata được; layout này là
// server component và chỉ bọc children.
export const metadata = { title: 'Rút tiền ví' };

export default function AdminWithdrawalsLayout({ children }) {
  return children;
}
