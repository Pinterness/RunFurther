'use client';
// Khối "Bảo mật" ở /account: người dùng tự đổi mật khẩu (PATCH /api/auth/password). Đổi xong thì server trả token mới
// cho tab này, còn token ở các thiết bị khác mất hiệu lực.
import { useState } from 'react';
import { api, rememberUser } from '../../lib/clientApi';

const MIN_LENGTH = 8;
const empty = { current: '', next: '', confirm: '' };

/**
 * @param {{ onChanged: (user: object) => void, currentLabel?: string }} props onChanged nhận tài khoản mới (đã hết cờ
 *   mustChangePassword); currentLabel đổi nhãn ô đầu, ví dụ khi người dùng đang gõ mật khẩu tạm do quản trị viên báo.
 */
export default function PasswordSettings({ onChanged, currentLabel = 'Mật khẩu hiện tại' }) {
  const [form, setForm] = useState(empty), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const field = key => ({ value: form[key], onChange: event => setForm({ ...form, [key]: event.target.value }) });

  async function submit(event) {
    event.preventDefault(); setError('');
    // Kiểm ở trình duyệt trước để báo ngay; server vẫn kiểm lại cùng luật.
    if (form.next.length < MIN_LENGTH) return setError(`Mật khẩu mới phải có ít nhất ${MIN_LENGTH} ký tự.`);
    if (form.next !== form.confirm) return setError('Mật khẩu nhập lại không khớp với mật khẩu mới.');
    setBusy(true);
    try {
      const data = await api('/auth/password', { method: 'PATCH', body: JSON.stringify({ currentPassword: form.current, newPassword: form.next }) });
      rememberUser(data.user, data.token);
      setForm(empty);
      onChanged(data.user);
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  }

  return <form className="profile-editor security-settings" onSubmit={submit}><section>
    <div className="section-heading"><h2>Đổi mật khẩu</h2><p>Mật khẩu mới có ít nhất {MIN_LENGTH} ký tự và khác mật khẩu đang dùng. Sau khi đổi, các thiết bị khác đang đăng nhập tài khoản này sẽ bị đăng xuất.</p></div>
    <div className="runner-fields">
      <label className="field-wide" htmlFor="security-current">{currentLabel}<input id="security-current" type="password" autoComplete="current-password" required {...field('current')} /></label>
      <label htmlFor="security-new">Mật khẩu mới<input id="security-new" type="password" autoComplete="new-password" required minLength={MIN_LENGTH} {...field('next')} /></label>
      <label htmlFor="security-confirm">Nhập lại mật khẩu mới<input id="security-confirm" type="password" autoComplete="new-password" required {...field('confirm')} /></label>
    </div>
    {error && <p role="alert" className="notice notice-error">{error}</p>}
    <div className="form-bottom"><button className="button-primary" disabled={busy}>{busy ? 'Đang đổi...' : 'Đổi mật khẩu'}</button></div>
  </section></form>;
}
