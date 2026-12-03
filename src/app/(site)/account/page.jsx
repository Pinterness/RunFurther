'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import RunnerAvatar from '../../../components/site/RunnerAvatar';
import AvatarEditor from '../../../components/site/AvatarEditor';
import RunnerFields from '../../../components/site/RunnerFields';
import VolunteerApplications from '../../../components/site/VolunteerApplications';
import TicketCard from '../../../components/site/TicketCard';
import { ClosedBookings, HoldingBookings } from '../../../components/site/MyBookings';
import { loadPaymentReviews } from '../../../lib/bookingGroups';
import CommunitySettings from '../../../components/site/CommunitySettings';
import PasswordSettings from '../../../components/site/PasswordSettings';
import CancelBookingDialog from '../../../components/site/CancelBookingDialog';
import { formatVnd } from '../../../lib/format';
import { api, blankProfile, rememberUser } from '../../../lib/clientApi';

export default function AccountPage() {
  const [user, setUser] = useState(null), [draft, setDraft] = useState({}), [profile, setProfile] = useState({ ...blankProfile });
  // Ngày sinh đã lưu trên server (khác ô đang gõ dở trong form): khung ảnh đại diện dùng nó để biết có cần xác nhận phụ huynh.
  const [savedBirthday, setSavedBirthday] = useState('');
  const [tickets, setTickets] = useState([]), [bookings, setBookings] = useState([]), [wallet, setWallet] = useState(null), [achievements, setAchievements] = useState(null), [payments, setPayments] = useState([]);
  // Đơn đang mở hộp hủy (P24): { bookingId, kind: 'PAID' | 'HOLD', eventName }.
  const [cancelTarget, setCancelTarget] = useState(null);
  const [loading, setLoading] = useState(true), [guest, setGuest] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [saving, setSaving] = useState(false), [tab, setTab] = useState('tickets');
  async function load() {
    setLoading(true); setError('');
    if (!localStorage.getItem('rf_token')) { setGuest(true); setLoading(false); return; }
    try {
      const account = await api('/auth/me');
      setGuest(false); setUser(account.user); setDraft(account.user); setProfile(account.profile); setSavedBirthday(account.profile?.birthday || ''); rememberUser(account.user);
      const responses = await Promise.allSettled([api('/registrations/me'), api('/bookings/me'), api('/wallet'), api('/registrations/achievements/me'), loadPaymentReviews(api)]);
      if (responses[0].status === 'fulfilled') setTickets(responses[0].value.registrations);
      if (responses[1].status === 'fulfilled') setBookings(responses[1].value.bookings);
      if (responses[2].status === 'fulfilled') setWallet(responses[2].value);
      if (responses[3].status === 'fulfilled') setAchievements(responses[3].value.achievements);
      // Yêu cầu đối soát chuyển khoản: cho biết đơn nào đang chờ chủ giải xác nhận hoặc đã bị từ chối.
      if (responses[4].status === 'fulfilled') setPayments(responses[4].value);
      // Danh sách đối soát là dữ liệu phụ: lỗi thì các nhóm đơn vẫn hiện, chỉ thiếu nhãn đối soát, nên không báo lỗi.
      if (responses.slice(0, 4).some(r => r.status === 'rejected')) setError('Một phần dữ liệu chưa tải được. Vui lòng thử lại.');
    } catch (error) { if (error.status === 401) setGuest(true); else setError(error.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  // Tab khác đổi mật khẩu hay đăng nhập lại (rf_token đổi): tải lại để không còn hiện màn đổi mật khẩu tạm đã xong.
  useEffect(() => {
    const reload = event => { if (event.key === 'rf_token') load(); };
    window.addEventListener('storage', reload);
    return () => window.removeEventListener('storage', reload);
  }, []);
  // Đổi mật khẩu xong thì đưa focus tới dòng thông báo, để trình đọc màn hình đọc được kết quả.
  const noticeRef = useRef(null), [focusNotice, setFocusNotice] = useState(false);
  useEffect(() => { if (focusNotice && notice) { noticeRef.current?.focus(); setFocusNotice(false); } }, [focusNotice, notice]);
  useEffect(() => {
    const syncTab = () => { if (window.location.hash === '#profile') setTab('profile'); if (window.location.hash === '#volunteers') setTab('volunteers'); if (window.location.hash === '#community') setTab('community'); if (window.location.hash === '#security') setTab('security'); };
    syncTab(); window.addEventListener('hashchange', syncTab);
    return () => window.removeEventListener('hashchange', syncTab);
  }, []);
  // Đổi ảnh đại diện xong (P29): cập nhật tài khoản và header ngay, giữ nguyên những ô đang sửa dở trong form.
  function changeAvatar(next) {
    setUser(next);
    setDraft(current => ({ ...current, avatarUrl: next.avatarUrl, avatar: next.avatar, avatarGuardianAckAt: next.avatarGuardianAckAt }));
    rememberUser(next);
  }
  async function save(event) {
    event.preventDefault(); setSaving(true); setNotice(''); setError('');
    try {
      const data = await api('/auth/me', { method: 'PATCH', body: JSON.stringify({ fullName: draft.fullName, phone: draft.phone, avatarTheme: draft.avatarTheme, profile }) });
      setUser(data.user); setDraft(data.user); setProfile(data.profile); setSavedBirthday(data.profile?.birthday || ''); rememberUser(data.user);
      setNotice('Đã lưu hồ sơ. Thông tin sẽ được tự điền khi bạn mua vé.');
    } catch (error) { setError(error.message); } finally { setSaving(false); }
  }
  // Hủy xong: báo số tiền đã vào ví (hoặc suất đã nhả), rồi tải lại vé, đơn và số dư ví.
  function cancelled(result) {
    const kind = cancelTarget?.kind;
    setCancelTarget(null); setError('');
    const refund = result.refund;
    setNotice(kind === 'HOLD' ? 'Đã hủy đơn giữ chỗ. Suất đã được trả lại, bạn có thể chọn cự ly khác.'
      : refund ? `Đã hủy vé. ${formatVnd(refund.amount)} đã vào ví RunFurther${refund.lockedAmount > 0 ? `, trong đó ${formatVnd(refund.lockedAmount)} chỉ dùng để mua vé` : ''}.` : 'Đã hủy vé.');
    setFocusNotice(true);
    load();
  }
  if (loading && !user) return <div className="runner-shell"><div className="runner-empty" role="status">Đang tải hồ sơ và vé của bạn...</div></div>;
  if (guest) return <div className="runner-shell"><section className="runner-guest"><RunnerAvatar large /><p className="section-index">Tài khoản RunFurther</p><h1>Mọi đường chạy.<br />Trong một tài khoản.</h1><p>Đăng nhập để lưu hồ sơ người chạy, quản lý vé và xem thành tích.</p><Link className="button-primary" href="/login?next=%2Faccount">Đăng nhập</Link><Link className="text-action" href="/register">Tạo tài khoản mới</Link></section></div>;
  if (!user) return <div className="runner-shell"><p role="alert">{error}</p><button onClick={load} className="button-dark">Thử lại</button></div>;
  // Đổi mật khẩu xong: cập nhật tài khoản (hết cờ mustChangePassword) và báo ở dòng trạng thái chung của trang.
  // Khi còn mật khẩu tạm, server từ chối các API khác (vé, ví...), nên đổi xong thì tải lại dữ liệu của trang.
  const passwordChanged = changed => { const wasForced = user.mustChangePassword; setUser(changed); setTab('security'); setError(''); setNotice('Đã đổi mật khẩu. Các thiết bị khác đang đăng nhập tài khoản này đã bị đăng xuất.'); setFocusNotice(true); if (wasForced) load(); };
  // Mật khẩu tạm do Super Admin đặt lại: chỉ hiện khối đổi mật khẩu, các phần khác chờ tới khi đổi xong.
  if (user.mustChangePassword) return <div className="runner-shell"><div className="runner-page-heading"><div><p className="section-index">Tài khoản RunFurther</p><h1>Đổi mật khẩu để tiếp tục</h1></div></div><p className="notice">Quản trị viên vừa đặt lại mật khẩu cho tài khoản của bạn. Hãy đặt một mật khẩu mới của riêng bạn trước khi tiếp tục dùng RunFurther.</p><PasswordSettings onChanged={passwordChanged} currentLabel="Mật khẩu tạm quản trị viên đã báo cho bạn" /></div>;
  return <div className="runner-shell"><div className="runner-page-heading"><div><p className="section-index">Tài khoản RunFurther</p><h1>Tài khoản & vé</h1></div><Link className="text-action" href="/events">Tìm giải chạy</Link></div>
    <section className="runner-cover"><RunnerAvatar large name={draft.fullName} theme={draft.avatarTheme} src={user.avatarUrl} /><div className="runner-identity"><p className="section-index">Người chạy RunFurther</p><h2>{user.fullName}</h2><p>{profile.club || 'Chạy theo nhịp của riêng mình.'}</p><small>Thành viên từ {new Date(user.createdAt).toLocaleDateString('vi-VN')}</small></div><button className="cover-edit" onClick={() => setTab('profile')}>Chỉnh sửa hồ sơ</button></section>
    <div className="runner-metrics"><div><span>{achievements?.completedRaces ?? '—'}</span><small>Giải đã hoàn thành</small></div><div><span>{achievements?.totalKm ?? '—'}<em> km</em></span><small>Quãng đường hoàn thành</small></div><div><span>{wallet ? Number(wallet.wallet.balance).toLocaleString('vi-VN') : '—'}<em> đ</em></span><Link href="/account/wallet">Ví của tôi</Link></div><div><span>{wallet?.runPoints.balance ?? '—'}</span><small>RunPoints tích lũy</small></div></div>
    <div className="runner-toolbar"><div className="runner-tabs account-tabs" aria-label="Nội dung tài khoản"><button aria-pressed={tab === 'tickets'} onClick={() => setTab('tickets')}>Vé của tôi <span>{tickets.length}</span></button><button aria-pressed={tab === 'profile'} onClick={() => setTab('profile')}>Hồ sơ người chạy</button><button aria-pressed={tab === 'volunteers'} onClick={() => setTab('volunteers')}>Tình nguyện viên</button><button aria-pressed={tab === 'community'} onClick={() => setTab('community')}>Cộng đồng</button><button aria-pressed={tab === 'security'} onClick={() => setTab('security')}>Bảo mật</button></div><button className="quiet-button" onClick={load} disabled={loading || saving}>{loading ? 'Đang tải...' : 'Cập nhật'}</button></div>
    {error && <p role="alert" className="notice notice-error">{error}</p>}{notice && <p role="status" className="notice" ref={noticeRef} tabIndex={-1}>{notice}</p>}
    {tab === 'security' ? <PasswordSettings onChanged={passwordChanged} /> : tab === 'community' ? <CommunitySettings onOpenRunnerProfile={() => setTab('profile')} /> : tab === 'volunteers' ? <VolunteerApplications /> : tab === 'tickets' ? <div className="runner-content-grid"><section><div className="section-heading"><h2>Vé tham gia giải</h2><p>Đơn đang giữ chỗ, vé đã cấp kèm BIB và mã QR, và các đơn đã hết hạn hoặc bị từ chối.</p></div><HoldingBookings bookings={bookings} payments={payments} onCancel={booking => setCancelTarget({ bookingId: booking._id, kind: 'HOLD', eventName: booking.eventId?.name })} /><h3 className="booking-group-title">Đã cấp vé</h3>{tickets.length ?<div className="runner-ticket-list">{tickets.map(ticket => <TicketCard ticket={ticket} key={ticket._id} onCancel={item => setCancelTarget({ bookingId: item.payment.bookingId, kind: 'PAID', eventName: item.eventId?.name })} />)}</div> : <div className="runner-empty"><span className="empty-track" aria-hidden="true">START</span><h4>Bạn chưa có vé</h4><p>Chọn một giải chạy. Sau khi thanh toán được xác nhận, vé sẽ xuất hiện tại đây.</p><Link className="button-dark" href="/events">Khám phá giải chạy</Link></div>}
      <ClosedBookings bookings={bookings} payments={payments} />
      {cancelTarget && <CancelBookingDialog {...cancelTarget} onClose={() => setCancelTarget(null)} onDone={cancelled} />}
    </section><aside className="runner-side"><h3>Thông tin người chạy</h3><p>Lưu ngày sinh, size áo và liên hệ khẩn cấp để không phải nhập lại mỗi lần đăng ký.</p><button className="text-action" onClick={() => setTab('profile')}>Hoàn thiện hồ sơ</button><hr /><Link href="/marketplace" className="side-link">Chuyển nhượng BIB</Link><Link href="/lookup" className="side-link">Tra cứu đăng ký</Link></aside></div> : <form className="profile-editor" onSubmit={save}><section><div className="section-heading"><h2>Thông tin cá nhân</h2><p>Thông tin được dùng cho các lượt mua vé mới. Vé đã cấp giữ nguyên thông tin lúc đăng ký.</p></div><div className="runner-fields"><label htmlFor="profile-name">Họ và tên<input id="profile-name" required maxLength={120} value={draft.fullName || ''} onChange={e => setDraft({ ...draft, fullName: e.target.value })} /></label><label htmlFor="profile-phone">Số điện thoại<input id="profile-phone" type="tel" required maxLength={30} value={draft.phone || ''} onChange={e => setDraft({ ...draft, phone: e.target.value })} /></label><label className="field-wide" htmlFor="profile-email">Email tài khoản<input id="profile-email" type="email" readOnly value={user.email} /></label></div><h3 className="form-subheading">Thông tin người chạy</h3><RunnerFields value={profile} onChange={setProfile} prefix="profile-runner" /><div className="form-bottom"><button className="button-primary" disabled={saving}>{saving ? 'Đang lưu...' : 'Lưu hồ sơ'}</button></div></section><AvatarEditor user={user} birthday={savedBirthday} theme={draft.avatarTheme} onThemeChange={avatarTheme => setDraft({ ...draft, avatarTheme })} onUserChange={changeAvatar} /></form>}
  </div>;
}
