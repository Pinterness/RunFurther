import '../globals.css';
import '../../components/site/site.css';
import '../../components/site/runner.css';
import SiteFooter from '../../components/site/SiteFooter';
import SiteHeader from '../../components/site/SiteHeader';
import SupportChat from '../../components/site/SupportChat';
import PasswordChangeGuard from '../../components/site/PasswordChangeGuard';
import { siteUrl } from '../../lib/seo';
import { SitePreferenceEffects } from '../../components/site/SitePreferences';

// Metadata chung: trang con chỉ cần đặt title ngắn, template tự thêm "· RunFurther". metadataBase để đường dẫn
// tương đối (canonical, ảnh chia sẻ) thành URL đầy đủ.
export const metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: 'RunFurther · Nền tảng giải chạy bộ Việt Nam', template: '%s · RunFurther' },
  description: 'Tìm giải chạy bộ trên khắp Việt Nam, đăng ký và thanh toán vé, nhận BIB, chuyển nhượng suất chạy và xem kết quả trên RunFurther.',
  applicationName: 'RunFurther',
  openGraph: { type: 'website', locale: 'vi_VN', siteName: 'RunFurther' },
};

export default function SiteLayout({ children }) {
  return <html lang="vi"><body><SitePreferenceEffects /><div className="app-shell"><SiteHeader /><main id="main-content" tabIndex={-1}>{children}</main><SiteFooter /><SupportChat /><PasswordChangeGuard /></div></body></html>;
}
