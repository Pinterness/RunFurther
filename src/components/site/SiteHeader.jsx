'use client';
import { logoutAccount } from './accountLogout.mjs';
import { API_BASE_URL, readApiJson } from '../../lib/apiUrl';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import NotificationBell from './NotificationBell';
import MessageShortcut from './MessageShortcut';
import RunnerAvatar from './RunnerAvatar';
import './site-header.css';

const navigation = [
  { href: '/', label: 'Trang chủ' },
  { href: '/events', label: 'Giải chạy' },
  { href: '/marketplace', label: 'Chuyển nhượng BIB' },
  { href: '/community', label: 'Cộng đồng' },
  { href: '/lookup', label: 'Tra cứu' },
];

// Mục ban tổ chức trong menu tài khoản, theo trạng thái đơn. Mọi mục đều dẫn tới /organizer: trang đó hiện form xin
// quyền, trạng thái chờ duyệt, lý do từ chối hoặc khu vực quản lý giải. Chưa biết trạng thái (null) thì không hiện.
const ORGANIZER_MENU_LABELS = {
  NONE: 'Đăng ký làm ban tổ chức',
  PENDING: 'Đơn ban tổ chức: đang chờ duyệt',
  REJECTED: 'Đăng ký lại làm ban tổ chức',
  APPROVED: 'Khu vực ban tổ chức',
};

export default function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  // Trạng thái đơn xin quyền tổ chức đọc từ API mỗi lần mở menu: null là chưa biết (đang tải hoặc lỗi), 'NONE' là
  // chưa có đơn, còn lại là PENDING, REJECTED, APPROVED.
  const [organizerStatus, setOrganizerStatus] = useState(null);
  const accountRef = useRef(null);
  const navRef = useRef(null);
  const menuButtonRef = useRef(null);
  const accountButtonRef = useRef(null);

  useEffect(() => {
    const sync = () => {
      setOrganizerStatus(null);
      try {
        const token = localStorage.getItem('rf_token');
        const stored = JSON.parse(localStorage.getItem('rf_user') || 'null');
        setUser(token && stored?.fullName ? stored : null);
      } catch { setUser(null); }
    };
    sync();
    setMenuOpen(false);
    setAccountOpen(false);
    window.addEventListener('storage', sync);
    window.addEventListener('rf-auth', sync);
    return () => { window.removeEventListener('storage', sync); window.removeEventListener('rf-auth', sync); };
  }, [pathname]);

  useEffect(() => {
    setOrganizerStatus(null);
    if (!accountOpen || !user || user.systemRole === 'SUPER_ADMIN') return;
    const token = localStorage.getItem('rf_token');
    if (!token) return;
    const controller = new AbortController();
    // Organizer approval is separate from RUNNER and from per-event roles.
    // Recheck when opening the menu; never grant a link from cached profile data.
    async function checkOrganizerAccess() {
      try {
        const response = await fetch((API_BASE_URL) + '/admin/organizer-access', {
          signal: controller.signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + token },
        });
        if (!response.ok) return;
        const data = await readApiJson(response);
        if (!controller.signal.aborted && localStorage.getItem('rf_token') === token) setOrganizerStatus(data.application?.status || 'NONE');
      } catch { /* Không kiểm được thì không hiện mục nào về ban tổ chức, để menu không báo sai trạng thái. */ }
    }
    checkOrganizerAccess();
    return () => controller.abort();
  }, [accountOpen, user]);

  useEffect(() => {
    const outside = event => {
      if (!accountRef.current?.contains(event.target)) setAccountOpen(false);
      if (menuOpen && !navRef.current?.contains(event.target) && !menuButtonRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const escape = event => {
      if (event.key !== 'Escape') return;
      if (accountOpen) { setAccountOpen(false); accountButtonRef.current?.focus(); }
      if (menuOpen) { setMenuOpen(false); menuButtonRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [menuOpen, accountOpen]);

  function logout() {
    logoutAccount();
    setUser(null); setOrganizerStatus(null); setAccountOpen(false); setMenuOpen(false);
    router.push('/login'); router.refresh();
  }

  return <>
    <a className="skip-link" href="#main-content">Đến nội dung chính</a>
    <header className="app-header rf-header">
      <Link className="app-brand" href="/" aria-label="RunFurther — Trang chủ">
        <span className="brand-strides" aria-hidden="true"><i /><i /><i /></span>
        <span>run<span className="brand-light">further</span><span className="brand-period">.</span></span>
      </Link>
      <nav ref={navRef} id="site-navigation" className={`app-nav ${menuOpen ? 'is-open' : ''}`} aria-label="Điều hướng chính">
        {navigation.map(item => {
          const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
          return <Link className={active ? 'is-active' : ''} href={item.href} key={item.href} aria-current={active ? 'page' : undefined} onClick={() => setMenuOpen(false)}>{item.label}</Link>;
        })}
        <Link className="mobile-register" href="/register">Tạo tài khoản</Link>
      </nav>
      <div className="app-user">
        {user && <div className="app-header-tools">
          <MessageShortcut key={'chat-' + (user.id || user._id)} insideInbox={pathname === '/messages' || pathname.startsWith('/messages/')} />
          <NotificationBell key={user.id || user._id} userId={user.id || user._id} />
        </div>}
        {user ? <div className="account-control" ref={accountRef}>
          <button ref={accountButtonRef} className="account-trigger" onClick={() => setAccountOpen(!accountOpen)} aria-expanded={accountOpen} aria-controls="account-dropdown" aria-label={user.fullName}>
            <RunnerAvatar name={user.fullName} theme={user.avatarTheme} src={user.avatarUrl} />
            <span className="account-name">{user.fullName}</span>
          </button>
          {accountOpen && <div className="account-dropdown" id="account-dropdown">
            <p>Tài khoản</p>
            <Link href="/account" onClick={() => setAccountOpen(false)}>Hồ sơ & vé của tôi</Link>
            <Link href="/account/wallet" onClick={() => setAccountOpen(false)}>Ví & RunPoints</Link>
            {user.systemRole === 'SUPER_ADMIN' ? <Link href="/admin" onClick={() => setAccountOpen(false)}>Kiểm duyệt nền tảng</Link> : ORGANIZER_MENU_LABELS[organizerStatus] && <Link href="/organizer" onClick={() => setAccountOpen(false)}>{ORGANIZER_MENU_LABELS[organizerStatus]}</Link>}
            <Link href="/settings" onClick={() => setAccountOpen(false)}>Cài đặt trang web</Link>
            <button onClick={logout}>Đăng xuất</button>
          </div>}
        </div> : <>
          <Link className="header-login" href="/login">Đăng nhập</Link>
          <Link className="header-register" href="/register">Tham gia ngay</Link>
        </>}
        <button ref={menuButtonRef} className={`menu-toggle ${menuOpen ? 'is-open' : ''}`} aria-label={menuOpen ? 'Đóng menu' : 'Mở menu'} aria-expanded={menuOpen} aria-controls="site-navigation" onClick={() => { setMenuOpen(!menuOpen); setAccountOpen(false); }}><span /><span /></button>
      </div>
    </header>
  </>;
}
