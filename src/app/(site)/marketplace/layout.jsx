// Trang chuyển nhượng là component client, không khai báo metadata được, nên đặt title ở layout.
export const metadata = {
  title: 'Chuyển nhượng BIB',
  description: 'Mua lại hoặc nhượng suất chạy và đồ chạy bộ giữa những người chạy trên RunFurther.',
};

export default function MarketplaceLayout({ children }) { return children; }
