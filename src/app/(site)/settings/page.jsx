import Link from 'next/link';
import SitePreferences from '../../../components/site/SitePreferences';
import '../../../components/site/community.css';

export const metadata = { title: 'Cài đặt trang web' };

export default function SettingsPage() {
  return <div className="runner-shell">
    <div className="runner-page-heading"><h1>Cài đặt trang web</h1></div>
    <section className="community-settings" aria-labelledby="display-settings">
      <div className="section-heading"><h2 id="display-settings">Hiển thị</h2></div>
      <SitePreferences />
    </section>
    <section className="community-settings" aria-labelledby="account-settings">
      <div className="section-heading"><h2 id="account-settings">Tài khoản</h2></div>
      <ul className="checklist">
        <li><Link className="text-action" href="/account#profile">Hồ sơ người chạy</Link></li>
        <li><Link className="text-action" href="/account#security">Bảo mật tài khoản</Link></li>
        <li><Link className="text-action" href="/chinh-sach-rieng-tu">Chính sách quyền riêng tư</Link></li>
      </ul>
    </section>
  </div>;
}
