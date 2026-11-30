'use client';
// Super Admin vừa đặt lại mật khẩu (mustChangePassword) thì người dùng chỉ được ở /account để đổi mật khẩu mới; mở
// trang khác sẽ bị đưa về khối Bảo mật. Cờ đọc từ rf_user, được cập nhật mỗi lần đăng nhập và mỗi lần /account tải
// /auth/me, nên đổi mật khẩu xong là hết bị chặn.
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';

const ALLOWED = ['/account', '/login'];

export default function PasswordChangeGuard() {
  const pathname = usePathname(), router = useRouter();
  useEffect(() => {
    function check() {
      let user = null;
      try { user = JSON.parse(localStorage.getItem('rf_user') || 'null'); } catch { user = null; }
      if (user?.mustChangePassword && localStorage.getItem('rf_token') && !ALLOWED.includes(pathname)) router.replace('/account#security');
    }
    check();
    // storage: tab khác vừa đăng nhập bằng mật khẩu tạm thì tab này cũng bị đưa về khối Bảo mật.
    window.addEventListener('rf-auth', check); window.addEventListener('storage', check);
    return () => { window.removeEventListener('rf-auth', check); window.removeEventListener('storage', check); };
  }, [pathname, router]);
  return null;
}
