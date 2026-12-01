// Trang tra cứu là component client, không khai báo metadata được, nên đặt title ở layout.
export const metadata = {
  title: 'Tra cứu BIB',
  description: 'Tìm lại BIB, trạng thái vé và tình trạng nhận race-kit bằng BIB, email hoặc số điện thoại đăng ký.',
};

export default function LookupLayout({ children }) { return children; }
