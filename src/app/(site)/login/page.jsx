'use client';
import { API_BASE_URL, readApiJson } from '../../../lib/apiUrl';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { nextPath, rememberUser } from '../../../lib/clientApi';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [destination, setDestination] = useState('/account');
  // Lời giải thích khi bị đưa về đây vì phiên đã bị chấm dứt (lib/clientApi.js), chỉ hiện một lần.
  const [sessionNotice, setSessionNotice] = useState('');
  const [forgotOpen, setForgotOpen] = useState(false), [forgotEmail, setForgotEmail] = useState(''), [forgotNote, setForgotNote] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false), [forgotMessage, setForgotMessage] = useState(''), [forgotError, setForgotError] = useState('');
  useEffect(() => {
    setDestination(nextPath());
    const notice = sessionStorage.getItem('rf_auth_notice');
    if (notice) { setSessionNotice(notice); sessionStorage.removeItem('rf_auth_notice'); }
  }, []);

  // Quên mật khẩu: không gửi mail, yêu cầu tới hàng chờ của Super Admin (POST /api/auth/forgot-password).
  const sendForgot = async (e) => {
    e.preventDefault();
    setForgotError(''); setForgotMessage(''); setForgotBusy(true);
    try {
      const res = await fetch(`${API_BASE_URL}/auth/forgot-password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: forgotEmail, note: forgotNote }) });
      const data = await readApiJson(res);
      if (!res.ok) throw new Error(data.message || 'Chưa gửi được yêu cầu. Vui lòng thử lại.');
      setForgotMessage(data.message);
    } catch (err) {
      setForgotError(err.message);
    } finally {
      setForgotBusy(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const apiUrl = API_BASE_URL;
      const res = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const data = await readApiJson(res);
      if (!res.ok) {
        throw new Error(data.message || 'Đăng nhập không thành công.');
      }

      rememberUser(data.user, data.token);
      // Mật khẩu tạm do Super Admin đặt lại: phải đổi mật khẩu trước khi làm việc khác.
      router.push(data.user.mustChangePassword ? '/account#security' : nextPath());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="runner-onboarding login-page">
      <aside className="onboarding-story">
        <p className="section-index">RUNFURTHER / TIẾP TỤC HÀNH TRÌNH</p>
        <h2 className="login-story-title">Đường chạy mới.<br />Vẫn là bạn.</h2>
        <p>Những tấm vé, cột mốc và thử thách tiếp theo đang chờ. Bắt đầu từ nơi bạn đã dừng lại.</p>
        <div className="onboarding-track" aria-hidden="true"><span>01</span><i /><span>GO</span></div>
        <small>Chạy theo nhịp của riêng mình.</small>
      </aside>
      <section className="onboarding-form" aria-labelledby="login-heading">
        <p className="section-index">CHÀO MỪNG TRỞ LẠI</p>
        <h1 id="login-heading">Tiếp bước cùng nhau.</h1>
        <p className="section-description">Đăng nhập để quản lý hồ sơ, vé và hành trình của bạn.</p>
        {sessionNotice && <p className="notice" role="status">{sessionNotice}</p>}
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <form onSubmit={handleLogin}>
          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input id="login-email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" />
          </div>
          <div className="field">
            <label htmlFor="login-password">Mật khẩu</label>
            <input id="login-password" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="Nhập mật khẩu của bạn" />
          </div>
          <button className="button-primary" type="submit" disabled={loading}>{loading ? 'Đang xác thực...' : 'Đăng nhập'}</button>
        </form>
        <p className="auth-switch">Chưa có tài khoản? <Link href={'/register?next=' + encodeURIComponent(destination)}>Tạo tài khoản mới</Link></p>
        <p className="auth-switch"><button className="text-action" type="button" aria-expanded={forgotOpen} aria-controls={forgotOpen ? 'forgot-password' : undefined} onClick={() => { setForgotOpen(!forgotOpen); if (!forgotEmail) setForgotEmail(email); }}>Quên mật khẩu?</button></p>
        {forgotOpen && <form id="forgot-password" className="forgot-password" onSubmit={sendForgot} aria-labelledby="forgot-heading">
          <h2 id="forgot-heading">Quên mật khẩu</h2>
          <p>RunFurther không gửi email. Bạn gửi yêu cầu ở đây, quản trị viên sẽ xác minh qua thông tin liên hệ bạn để lại rồi đặt lại mật khẩu giúp bạn.</p>
          <div className="field">
            <label htmlFor="forgot-email">Email đã đăng ký</label>
            <input id="forgot-email" type="email" autoComplete="email" required maxLength={254} value={forgotEmail} onChange={e => setForgotEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="forgot-note">Cách liên hệ để xác minh (không bắt buộc)</label>
            <textarea id="forgot-note" rows={3} maxLength={500} value={forgotNote} onChange={e => setForgotNote(e.target.value)} placeholder="Ví dụ: số điện thoại và giờ bạn nghe máy được" />
          </div>
          {forgotMessage && <p className="notice" role="status">{forgotMessage}</p>}
          {forgotError && <p className="notice notice-error" role="alert">{forgotError}</p>}
          <button className="button-dark" type="submit" disabled={forgotBusy}>{forgotBusy ? 'Đang gửi...' : 'Gửi yêu cầu'}</button>
        </form>}
      </section>
    </div>
  );
}
