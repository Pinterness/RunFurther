'use client';
// Tab "Người dùng" của trang quản trị (P19): hàng chờ quên mật khẩu, tìm tài khoản, khóa hoặc mở khóa kèm lý do, đặt
// lại mật khẩu (không gửi mail: mật khẩu tạm hiện đúng một lần để Super Admin báo cho người dùng), và gỡ ảnh đại diện
// tự tải không phù hợp (P29).
// Không có nút thao tác với chính mình hay với Super Admin khác; server cũng chặn hai trường hợp này.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/clientApi';
import Modal from './Modal';
import RunnerAvatar from './RunnerAvatar';

const roles = { RUNNER: 'Người chạy', USER: 'Người dùng', ORGANIZER: 'Ban tổ chức', SUPER_ADMIN: 'Super Admin' };
const statuses = { ACTIVE: 'Hoạt động', BANNED: 'Đã khóa' };
const dateTime = value => (value ? new Date(value).toLocaleString('vi-VN') : '');

/**
 * @param {{ currentUserId?: string }} props Id của Super Admin đang xem, để ẩn nút thao tác ở dòng của chính mình.
 */
export default function UserAdmin({ currentUserId }) {
  // reloadKey: bấm Tìm lại với đúng chuỗi cũ thì vẫn tải lại danh sách.
  const [draft, setDraft] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(1), [reloadKey, setReloadKey] = useState(0);
  const [list, setList] = useState({ users: [], total: 0, pageSize: 20 }), [requests, setRequests] = useState([]);
  // loaded: đã có danh sách lần đầu; các lần tải sau giữ bảng cũ trên màn hình để focus không bị mất.
  const [loading, setLoading] = useState(true), [loaded, setLoaded] = useState(false), [error, setError] = useState(''), [dismissing, setDismissing] = useState(null);
  // action: { type: 'status', user, status }, { type: 'reset', user } hoặc { type: 'avatar', user }.
  const [action, setAction] = useState(null), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [formError, setFormError] = useState('');
  const [temporary, setTemporary] = useState(''), [copied, setCopied] = useState(false);
  // Ảnh xem trước trong hộp thoại gỡ ảnh không tải được (URL hỏng): hiện câu báo thay cho ảnh vỡ.
  const [previewBroken, setPreviewBroken] = useState(false);
  // Gỡ ảnh xong: câu báo cho trình đọc màn hình, và id dòng cần nhận focus (nút "Gỡ ảnh đại diện" vừa biến mất khỏi dòng).
  const [notice, setNotice] = useState(''), [focusRow, setFocusRow] = useState(null);
  const tableRef = useRef(null);
  // Số thứ tự lần tải gần nhất: tìm hai lần liên tiếp mà kết quả lần đầu về sau thì bỏ kết quả đó, không để nó đè lên
  // kết quả của lần tìm mới.
  const latest = useRef(0);

  async function load() {
    const ticket = ++latest.current;
    setLoading(true); setError('');
    try {
      const [users, queue] = await Promise.all([
        api('/admin/platform/users?' + new URLSearchParams({ q: search, page: String(page) })),
        api('/admin/platform/password-requests'),
      ]);
      if (ticket !== latest.current) return;
      setList(users); setRequests(queue.requests); setLoaded(true);
    } catch (failure) {
      if (ticket === latest.current) setError(failure.message);
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }
  useEffect(() => { load(); }, [search, page, reloadKey]);
  useEffect(() => {
    if (!focusRow) return;
    tableRef.current?.querySelector(`tr[data-user-id="${focusRow}"] .organizer-row-actions button`)?.focus();
    setFocusRow(null);
  }, [list, focusRow]);

  const manageable = user => user && user.id !== currentUserId && user.systemRole !== 'SUPER_ADMIN';
  function open(next) { setAction(next); setReason(''); setFormError(''); setTemporary(''); setCopied(false); setPreviewBroken(false); }
  // Đóng hộp thoại thì xóa luôn mật khẩu tạm khỏi bộ nhớ của trang: nó chỉ được hiện một lần.
  function close() { if (busy) return; setAction(null); setTemporary(''); setCopied(false); }

  async function submitStatus(event) {
    event.preventDefault(); setBusy(true); setFormError('');
    try {
      await api(`/admin/platform/users/${action.user.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: action.status, reason }) });
      setAction(null); await load();
    } catch (failure) { setFormError(failure.message); } finally { setBusy(false); }
  }

  async function submitReset() {
    setBusy(true); setFormError('');
    try {
      const data = await api(`/admin/platform/users/${action.user.id}/reset-password`, { method: 'POST' });
      setTemporary(data.temporaryPassword);
      // Mật khẩu đã đặt lại xong: mở khóa nút Xong ngay, danh sách tải lại ở nền.
      setBusy(false);
      load();
    } catch (failure) { setFormError(failure.message); setBusy(false); }
  }

  async function submitAvatarRemoval() {
    setBusy(true); setFormError('');
    try {
      await api(`/admin/platform/users/${action.user.id}/avatar`, { method: 'DELETE' });
      const { id, fullName } = action.user;
      setAction(null); await load();
      setNotice(`Đã gỡ ảnh đại diện của ${fullName}.`); setFocusRow(id);
    } catch (failure) { setFormError(failure.message); } finally { setBusy(false); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(temporary); setCopied(true); }
    catch { setFormError('Trình duyệt không cho sao chép tự động. Hãy chọn mật khẩu và sao chép bằng tay.'); }
  }

  async function dismiss(request) {
    if (dismissing) return;
    setError(''); setDismissing(request.id);
    try { await api(`/admin/platform/password-requests/${request.id}/dismiss`, { method: 'POST' }); await load(); }
    catch (failure) { setError(failure.message); } finally { setDismissing(null); }
  }

  const pages = Math.max(1, Math.ceil(list.total / (list.pageSize || 20)));
  return <div className="user-admin">
    {error && <p role="alert" className="notice notice-error">{error} <button onClick={load}>Thử lại</button></p>}

    <section className="user-admin-requests" aria-labelledby="password-requests-heading">
      <div className="section-heading"><h2 id="password-requests-heading">Yêu cầu quên mật khẩu</h2><p>Người dùng gửi từ màn đăng nhập. Hãy xác minh đúng chủ tài khoản (gọi số điện thoại trong hồ sơ hoặc cách liên hệ họ ghi) trước khi đặt lại mật khẩu.</p></div>
      {!loading && !requests.length && <p className="runner-empty">Không có yêu cầu nào đang chờ.</p>}
      <div className="organizer-staff-list">{requests.map(request => <article className="organizer-staff" key={request.id}><div>
        <h3>{request.email}</h3>
        <p>{request.user ? `${request.user.fullName} · ${request.user.phone || 'chưa có số điện thoại'} · ${statuses[request.user.status] || request.user.status}` : 'Tài khoản không còn tồn tại'}</p>
        {request.note && <p>Ghi chú: {request.note}</p>}
        <small>Gửi {request.requestCount} lần · lần cuối {dateTime(request.updatedAt)}</small>
      </div><div className="organizer-row-actions">
        {manageable(request.user) && request.user.status === 'ACTIVE' && <button className="button-dark" onClick={() => open({ type: 'reset', user: { ...request.user, email: request.email } })}>Đặt lại mật khẩu</button>}
        {manageable(request.user) && request.user.status !== 'ACTIVE' && <small>Tài khoản đang bị khóa: mở khóa ở bảng bên dưới trước khi đặt lại mật khẩu.</small>}
        <button className="quiet-button" disabled={dismissing === request.id} onClick={() => dismiss(request)}>{dismissing === request.id ? 'Đang bỏ qua...' : 'Bỏ qua'}</button>
      </div></article>)}</div>
    </section>

    <section aria-labelledby="user-list-heading">
      <div className="section-heading"><h2 id="user-list-heading">Tài khoản</h2><p>Khóa tài khoản thì người đó bị đăng xuất ở mọi thiết bị ngay từ thao tác kế tiếp, và không đăng nhập lại được tới khi mở khóa.</p></div>
      <form role="search" className="user-admin-search" onSubmit={event => { event.preventDefault(); setPage(1); setSearch(draft.trim()); setReloadKey(key => key + 1); }}>
        <label htmlFor="user-search">Tìm theo email hoặc họ tên</label>
        <div><input id="user-search" type="search" maxLength={100} value={draft} onChange={event => setDraft(event.target.value)} /><button className="button-dark" type="submit">Tìm</button></div>
      </form>
      {loading && <p role="status">Đang tải...</p>}
      <p className="user-admin-notice" aria-live="polite">{notice}</p>
      {loaded && <div ref={tableRef} className="user-admin-table" role="region" aria-label="Danh sách tài khoản" tabIndex={0}><table>
        <thead><tr><th scope="col">Email</th><th scope="col">Họ tên</th><th scope="col">Vai trò</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
        <tbody>{list.users.map(user => <tr key={user.id} data-user-id={user.id}>
          <td>{user.email}</td>
          <td><span className="user-admin-name"><RunnerAvatar name={user.fullName} theme={user.avatarTheme} src={user.avatarUrl} /><span>{user.fullName}{user.id === currentUserId && <small> (bạn)</small>}</span></span></td>
          <td>{roles[user.systemRole] || user.systemRole}</td>
          <td><span className="ticket-status">{statuses[user.status] || user.status}</span>{user.mustChangePassword && <small>Đang chờ đổi mật khẩu tạm</small>}{user.statusReason && <small>{user.statusReason} · {dateTime(user.statusChangedAt)}</small>}{user.avatarRemovedAt && <small>Đã gỡ ảnh đại diện · {dateTime(user.avatarRemovedAt)}</small>}</td>
          <td>{manageable(user) && <div className="organizer-row-actions">
            <button className="quiet-button" onClick={() => open({ type: 'status', user, status: user.status === 'BANNED' ? 'ACTIVE' : 'BANNED' })}>{user.status === 'BANNED' ? 'Mở khóa' : 'Khóa'}</button>
            {user.status === 'ACTIVE' && <button className="text-action" onClick={() => open({ type: 'reset', user })}>Đặt lại mật khẩu</button>}
            {user.avatarKind === 'upload' && <button className="text-action" onClick={() => open({ type: 'avatar', user })}>Gỡ ảnh đại diện</button>}
          </div>}</td>
        </tr>)}</tbody>
      </table>{!list.users.length && <p className="runner-empty">Không có tài khoản phù hợp.</p>}</div>}
      <nav className="market-pagination" aria-label="Trang danh sách tài khoản"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Trước</button><span>Trang {page} / {pages}</span><button disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau</button></nav>
    </section>

    {action?.type === 'status' && <Modal title={(action.status === 'BANNED' ? 'Khóa tài khoản: ' : 'Mở khóa tài khoản: ') + action.user.email} busy={busy} onClose={close}><form onSubmit={submitStatus}>
      <p className="dialog-copy">{action.status === 'BANNED' ? 'Người này bị đăng xuất ở mọi thiết bị ngay từ thao tác kế tiếp, và không đăng nhập được tới khi mở khóa.' : 'Người này đăng nhập lại được bằng mật khẩu đang có. Các phiên đăng nhập cũ vẫn không dùng lại được.'} Lý do được lưu cùng người thực hiện và thời điểm.</p>
      <div className="runner-fields"><label className="field-wide" htmlFor="user-status-reason">Lý do<textarea id="user-status-reason" required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label></div>
      {formError && <p role="alert" className="notice notice-error">{formError}</p>}
      <div className="form-bottom"><button className="button-primary" disabled={busy || !reason.trim()}>{action.status === 'BANNED' ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}</button></div>
    </form></Modal>}

    {action?.type === 'avatar' && <Modal title={'Gỡ ảnh đại diện: ' + action.user.email} busy={busy} onClose={close}>
      <div className="avatar-review">
        {action.user.avatarUrl && !previewBroken
          ? <img src={action.user.avatarUrl} alt={'Ảnh đại diện hiện tại của ' + action.user.fullName} width={160} height={160} onError={() => setPreviewBroken(true)} />
          : <p className="avatar-review-missing">Không tải được ảnh xem trước. Bạn vẫn có thể gỡ ảnh này.</p>}
        <p className="dialog-copy">Ảnh bị xóa hẳn khỏi máy chủ ảnh và bộ nhớ đệm CDN; người này quay về ảnh đại diện bằng chữ cái đầu của tên và có thể tải ảnh khác. Người gỡ và thời điểm được lưu lại.</p>
      </div>
      {formError && <p role="alert" className="notice notice-error">{formError}</p>}
      <div className="form-bottom"><button className="button-danger" disabled={busy} onClick={submitAvatarRemoval}>{busy ? 'Đang gỡ...' : 'Gỡ ảnh đại diện'}</button></div>
    </Modal>}

    {action?.type === 'reset' && <Modal title={'Đặt lại mật khẩu: ' + action.user.email} busy={busy} onClose={close}>
      {!temporary ? <>
        <p className="dialog-copy">Mật khẩu hiện tại của tài khoản này ngừng hoạt động ngay, mọi thiết bị đang đăng nhập bị đăng xuất. Bạn sẽ thấy mật khẩu tạm đúng một lần để báo cho người dùng; họ phải đổi mật khẩu mới ngay khi đăng nhập.</p>
        {formError && <p role="alert" className="notice notice-error">{formError}</p>}
        <div className="form-bottom"><button className="button-primary" disabled={busy} onClick={submitReset}>{busy ? 'Đang đặt lại...' : 'Đặt lại mật khẩu'}</button></div>
      </> : <>
        <p className="dialog-copy">Mật khẩu tạm (chỉ hiện lần này, đóng hộp thoại là không xem lại được):</p>
        <p className="temporary-password"><code id="temporary-password">{temporary}</code></p>
        <p className="dialog-copy">Báo mật khẩu này cho người dùng qua kênh bạn đã xác minh, không gửi vào nhóm chat chung.</p>
        {formError && <p role="alert" className="notice notice-error">{formError}</p>}
        <div className="form-bottom"><button className="quiet-button" type="button" onClick={copy}>{copied ? 'Đã sao chép' : 'Sao chép'}</button><button className="button-primary" type="button" onClick={close}>Xong</button></div>
      </>}
    </Modal>}
  </div>;
}
