import LandingPage from '../../components/site/LandingPage';
export const metadata = {
  // Trang chủ giữ nguyên khẩu hiệu, không thêm đuôi "· RunFurther" của template.
  title: { absolute: 'RunFurther — Bước ra ngoài. Chạy xa hơn.' },
  description: 'Khám phá giải chạy, chọn cự ly của bạn và bắt đầu hành trình tiếp theo cùng RunFurther.',
};
export default function HomePage() { return <LandingPage />; }
