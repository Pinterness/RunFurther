'use client';
import AssignmentTasksField from '../../../../../components/staff/AssignmentTasksField';
import { tasksFromText } from '../../../../../lib/staffTasks.cjs';
import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { ticketStatuses } from '../../../../../lib/statusLabels';
import { api } from '../../../../../lib/clientApi';
import { staleStatusNote } from '../../../../../lib/eventPhase';
import EventEditor, { eventStatuses } from '../../../../../components/site/EventEditor';
import VolunteerApplications from '../../../../../components/site/VolunteerApplications';
import PaymentReview from '../../../../../components/site/PaymentReview';
import EventRefundPanel from '../../../../../components/site/EventRefundPanel';
import Modal from '../../../../../components/site/Modal';
import CsvDownloadButton from '../../../../../components/site/CsvDownloadButton';
import ResultImport from '../../../../../components/site/ResultImport';
import StationPicker from '../../../../../components/staff/StationPicker';
import stationKinds from '../../../../../lib/stationKinds.cjs';
import { exportFileName, revenueCsv, runnersCsv } from '../../../../../lib/organizerExport';
const roles = { STAFF_MANAGER: 'Quản lý nhân sự', CHECKIN: 'Check-in', RACE_KIT: 'Phát race-kit', CHECKPOINT: 'Trạm kiểm soát', MARSHAL: 'Điều phối đường chạy', TIMING: 'Tính giờ', WATER_STATION: 'Trạm nước', MEDICAL: 'Y tế', VOLUNTEER: 'Tình nguyện viên' };
const emptyCategory = { name: '', code: '', distance: '', price: '', quotaTotal: '', minAge: '', cutOffTimeMinutes: '' };
export default function ManagedEventPage({ params }) {
  const { eventId } = use(params), endpoint = '/admin/events/' + eventId;
  const [data, setData] = useState(null), [accounts, setAccounts] = useState([]), [runners, setRunners] = useState([]), [total, setTotal] = useState(0), [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true), [guest, setGuest] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [tab, setTab] = useState('info'), [modal, setModal] = useState(''), [formError, setFormError] = useState(''), [detailsLoading, setDetailsLoading] = useState(false), [detailsError, setDetailsError] = useState(''), [refresh, setRefresh] = useState(0);
  const [category, setCategory] = useState(emptyCategory), [staff, setStaff] = useState({ employeeName: '', email: '', accountType: 'CHECKIN', locationName: '', stationId: '', tasksText: '' });
  const [stationBusy, setStationBusy] = useState(false);
  async function load() {
    setLoading(true); setError('');
    if (!localStorage.getItem('rf_token')) { setGuest(true); setLoading(false); return; }
    try { setData(await api(endpoint)); setGuest(false); } catch (error) { if (error.status === 401) setGuest(true); else setError(error.message); } finally { setLoading(false); }
  }
  useEffect(() => { setData(null); load(); }, [eventId]);
  useEffect(() => {
    const syncTab = () => { if (window.location.hash === '#volunteers') setTab('volunteers'); };
    syncTab(); window.addEventListener('hashchange', syncTab);
    return () => window.removeEventListener('hashchange', syncTab);
  }, [eventId]);
  useEffect(() => {
    if (!data || !['staff','runners'].includes(tab)) return;
    const controller = new AbortController(); setDetailsLoading(true); setDetailsError('');
    api(endpoint + (tab === 'staff' ? '/staff' : '/registrations?page=' + page), { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { if (tab === 'staff') setAccounts(result.accounts); else { setRunners(result.registrations); setTotal(result.total); } } })
      .catch(error => { if (!controller.signal.aborted) { if (error.status === 401) setGuest(true); setDetailsError(error.message); } })
      .finally(() => { if (!controller.signal.aborted) setDetailsLoading(false); });
    return () => controller.abort();
  }, [data, tab, page, refresh, endpoint]);
  async function saveEvent(value) {
    setBusy(true); setError(''); setNotice('');
    try { const result = await api(endpoint, { method: 'PATCH', body: JSON.stringify(value) }); setData({ ...data, event: result.event }); setNotice('Đã lưu thông tin sự kiện.'); return result; }
    catch (error) { if (error.status === 401) setGuest(true); else if (error.data?.field) return { error: error.data }; else setError(error.message); } finally { setBusy(false); }
  }
  async function saveModal(e) {
    e.preventDefault(); if (stationBusy) return; setBusy(true); setFormError('');
    try {
      if (modal === 'category') {
        const rules = {}; if (category.minAge !== '') rules.minAge = Number(category.minAge); if (category.cutOffTimeMinutes !== '') rules.cutOffTimeMinutes = Number(category.cutOffTimeMinutes);
        await api(endpoint + '/categories' + (category._id ? '/' + category._id : ''), { method: category._id ? 'PATCH' : 'POST', body: JSON.stringify({ name: category.name, code: category.code, distance: Number(category.distance), price: Number(category.price), quotaTotal: Number(category.quotaTotal), rules }) });
        setData(await api(endpoint)); setNotice('Đã lưu cự ly.');
      } else {
        await api(endpoint + '/staff' + (staff._id ? '/' + staff._id : ''), { method: staff._id ? 'PATCH' : 'POST', body: JSON.stringify({ ...staff, tasks: tasksFromText(staff.tasksText || '') }) }); setRefresh(value => value + 1); setNotice(staff._id ? 'Đã cập nhật vai trò và vị trí phân công.' : 'Đã tạo phân công nhân sự. Chỉ chia sẻ mã với đúng người được phân công.');
      }
      setModal('');
    } catch (error) { if (error.status === 401) { setModal(''); setGuest(true); } else setFormError(error.message); } finally { setBusy(false); }
  }
  async function staffAction(account, body) {
    setBusy(true); setError(''); setNotice('');
    try { await api(endpoint + '/staff/' + account._id, { method: 'PATCH', body: JSON.stringify(body) }); setRefresh(value => value + 1); setNotice(body.rotateCode ? 'Đã đổi mã. Mã cũ không còn sử dụng được.' : 'Đã cập nhật quyền truy cập của nhân sự.'); }
    catch (error) { if (error.status === 401) setGuest(true); else setError(error.message); } finally { setBusy(false); }
  }
  if (guest) return <div className="runner-shell runner-guest"><h1>Đăng nhập để quản lý giải.</h1><p>Sử dụng tài khoản cá nhân đã tạo sự kiện này.</p><Link className="button-primary" href={'/login?next=' + encodeURIComponent('/organizer/events/' + eventId)}>Đăng nhập</Link></div>;
  if (loading && !data) return <div className="runner-shell" role="status">Đang tải sự kiện...</div>;
  if (!data) return <div className="runner-shell"><h1>Chưa thể mở sự kiện.</h1><p role="alert" className="notice notice-error">{error}</p><div className="runner-error-actions"><button className="quiet-button" onClick={load}>Thử lại</button><Link className="text-action" href="/organizer">Về sự kiện của tôi</Link></div></div>;
  const suspended = ['HIDDEN', 'SUSPENDED'].includes(data.event.moderation?.state);
  return <div className="runner-shell organizer-page"><Link className="text-action" href="/organizer">Sự kiện của tôi</Link><div className="runner-page-heading organizer-heading"><div>{staleStatusNote(data.event) && <p className="notice status-note">{staleStatusNote(data.event)}</p>}<p className="section-index">{eventStatuses[data.event.status]} / Ban tổ chức</p><h1>{data.event.name}</h1></div>{!['DRAFT','CANCELLED'].includes(data.event.status) && <Link className="quiet-button" href={'/events/' + data.event.slug}>Xem trang công khai</Link>}</div><div className="runner-toolbar"><div className="runner-tabs organizer-tabs" aria-label="Nội dung quản lý giải">{[['info','Thông tin giải'],['categories','Cự ly & vé'],['staff','Nhân sự'],['volunteers','Tình nguyện viên'],['runners','Người chạy'],['results','Kết quả'],['payments','Tiền vé']].map(([key,label]) => <button key={key} aria-pressed={tab === key} disabled={busy} onClick={() => { setTab(key); setError(''); setNotice(''); }}>{label}</button>)}</div></div>
  {error && <p role="alert" className="notice notice-error">{error}</p>}{notice && <p role="status" className="notice">{notice}</p>}
  {/* P24: giải đã hủy thì khung hoàn tiền nằm trên cùng, ở mọi tab, để chủ giải không quên hoàn tiền cho người chạy. */}
  {data.event.status === 'CANCELLED' && <EventRefundPanel endpoint={endpoint} cancelled />}
  {!suspended && ['PUBLISHED', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED'].includes(data.event.status) && <p><Link className="quiet-button" href={'/events/' + data.event.slug + '/staff/ops'} onClick={() => sessionStorage.removeItem('rf_staff')}>Mở Phòng điều hành ngày đua</Link></p>}
  {suspended && <p className="notice notice-error">Giải đã bị ẩn/tạm ngừng: {data.event.moderation.reason}. Dữ liệu được giữ lại; chỉ Super Admin có thể khôi phục.</p>}
  {tab === 'volunteers' && <VolunteerApplications key={eventId} endpoint={endpoint + '/volunteers'} manage suspended={suspended} />}
  {tab === 'payments' && <><div className="organizer-section-heading"><div><h2>Báo cáo doanh thu</h2><p>Theo từng cự ly: vé đã bán, tiền thực thu, phần giảm bằng RunPoints, vé đã hủy và tiền đã hoàn vào ví.</p></div><CsvDownloadButton label="Tải báo cáo doanh thu" path={endpoint + '/revenue'} build={revenueCsv} fileName={() => exportFileName(data.event.slug, 'doanh-thu')} /></div>{data.event.status !== 'CANCELLED' && <EventRefundPanel endpoint={endpoint} />}<PaymentReview endpoint={endpoint} suspended={suspended} /></>}
  <fieldset disabled={suspended} style={{ minWidth: 0, border: 0, padding: 0 }}>
  {/* Ẩn thay vì gỡ khỏi trang: sang tab Người chạy tra BIB rồi quay lại vẫn còn bảng đã dán (soát chuyên gia 03-12). */}
  <div hidden={tab !== 'results'}><ResultImport key={eventId} endpoint={endpoint} cancelled={data.event.status === 'CANCELLED'} resultsHref={['DRAFT','CANCELLED'].includes(data.event.status) ? null : '/events/' + data.event.slug + '/results'} /></div>
  {tab === 'info' && <section className="organizer-panel"><h2>Thông tin & lịch trình</h2><p className="organizer-hint">Chỉ chủ giải được thay đổi thông tin này. Super Admin chỉ kiểm duyệt giải.</p><EventEditor key={data.event._id} event={data.event} onSave={saveEvent} busy={busy} /></section>}
  {tab === 'categories' && <section><div className="organizer-section-heading"><div><h2>Cự ly & số suất</h2><p>Không thể giảm số suất xuống dưới tổng vé đã bán và chỗ đang giữ.</p></div><button className="button-dark" onClick={() => { setCategory(emptyCategory); setFormError(''); setModal('category'); }}>Thêm cự ly</button></div>{data.categories.length ? <div className="organizer-events">{data.categories.map(item => <article key={item._id} className="organizer-event"><span className="section-index">{item.code}</span><h2>{item.distance} km · {item.name}</h2><p>{Number(item.price).toLocaleString('vi-VN')}đ / vé</p><p>Đã bán {item.quotaSold} · Đang giữ {item.quotaHold} · Tổng {item.quotaTotal}</p><button className="text-action" onClick={() => { setCategory({ ...item, minAge: item.rules?.minAge ?? '', cutOffTimeMinutes: item.rules?.cutOffTimeMinutes ?? '' }); setFormError(''); setModal('category'); }}>Chỉnh sửa cự ly</button></article>)}</div> : <div className="runner-empty">Chưa có cự ly. Thêm ít nhất một cự ly trước khi mở bán vé.</div>}</section>}
  {['staff','runners'].includes(tab) && <>{detailsError ? <p role="alert" className="notice notice-error">{detailsError} <button className="text-action" onClick={() => setRefresh(value => value + 1)}>Thử lại</button></p> : detailsLoading ? <p role="status">Đang tải dữ liệu...</p> : tab === 'staff' ? <section><div className="organizer-section-heading"><div><h2>Đội ngũ của sự kiện</h2><p>Mỗi mã chỉ có hiệu lực trong giải này. Khóa quyền hoặc đổi mã khi cần thu hồi truy cập.</p></div><button className="button-dark" onClick={() => { setStaff({ employeeName: '', email: '', accountType: 'CHECKIN', locationName: '', stationId: '', tasksText: '' }); setFormError(''); setModal('staff'); }}>Thêm nhân sự</button></div><p className="notice">Cổng nhân sự: <Link href={'/events/' + data.event.slug + '/staff-login'}>/events/{data.event.slug}/staff-login</Link>. Quyền quản lý sự kiện dùng tài khoản cá nhân. Các màn hiện có: điểm danh, phát race kit, khung báo cáo trạm và Phòng điều hành.</p><div className="organizer-staff-list">{accounts.map(account => <article key={account._id} className="organizer-staff"><div><h3>{account.employeeName}</h3><p>{roles[account.accountType] || 'Chủ sự kiện'} · {account.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã khóa'}</p><small>{account.userId?.email || 'Đăng nhập bằng mã nhân sự'} {account.assignment?.locationName && '· ' + account.assignment.locationName}{typeof account.assignment?.km === 'number' && ' · km ' + account.assignment.km.toLocaleString('vi-VN')}</small></div>{account.accountType !== 'EVENT_ADMIN' && <>{account.accountType !== 'MEDICAL' && <details><summary>Xem mã đăng nhập</summary><code>{account.loginCode}</code></details>}<div className="organizer-row-actions"><button className="quiet-button" disabled={busy} onClick={() => staffAction(account, { status: account.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' })}>{account.status === 'ACTIVE' ? 'Khóa quyền' : 'Mở quyền'}</button><button className="quiet-button" disabled={busy} onClick={() => { setStaff({ ...account, email: account.userId?.email || '', locationName: account.assignment?.locationName || '', stationId: account.assignment?.stationId || '', tasksText: (account.assignment?.tasks || []).join('\n') }); setFormError(''); setModal('staff'); }}>Sửa phân công</button><button className="quiet-button" disabled={busy} onClick={() => staffAction(account, { rotateCode: true })}>Đổi mã</button></div></>}</article>)}</div></section> : <section><div className="organizer-section-heading"><div><h2>Người chạy của giải</h2><p>{total} đăng ký đã cấp vé. Trang {page} / {Math.max(1, Math.ceil(total / 50))}.</p></div><CsvDownloadButton label="Tải danh sách người chạy" path={endpoint + '/runners/export'} build={result => runnersCsv(result.rows)} fileName={() => exportFileName(data.event.slug, 'nguoi-chay')} warningOf={result => result.truncated ? `File chỉ gồm ${result.rows.length.toLocaleString('vi-VN')} người đầu tiên theo thứ tự BIB, trong tổng số ${result.total.toLocaleString('vi-VN')} người chạy.` : ''} note="File có số điện thoại người chạy. Chỉ lưu trên máy của ban tổ chức, không gửi vào nhóm chung." disabled={!total} /></div>{runners.length ? <div className="organizer-table-wrap" role="region" aria-label="Danh sách người chạy, cuộn ngang để xem thêm" tabIndex={0}><table className="organizer-table"><thead><tr><th scope="col">BIB</th><th scope="col">Người chạy</th><th scope="col">Cự ly</th><th scope="col">Trạng thái</th><th scope="col">Hậu cần</th></tr></thead><tbody>{runners.map(runner => <tr key={runner._id}><td>{runner.bibNumber}</td><td><strong>{runner.runnerProfile.fullName}</strong><small>{runner.runnerProfile.email}</small></td><td>{runner.categoryId?.name}</td><td>{ticketStatuses[runner.status] || 'Chưa xác định'}</td><td>{runner.logistics.hasCheckedIn ? 'Đã check-in' : 'Chưa check-in'}<small>{runner.logistics.raceKitIssued ? 'Đã nhận kit' : 'Chưa nhận kit'}</small></td></tr>)}</tbody></table></div> : <div className="runner-empty">Chưa có vé được cấp trong sự kiện này.</div>}<nav className="market-pagination" aria-label="Trang người chạy"><button className="quiet-button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</button><button className="quiet-button" disabled={page * 50 >= total} onClick={() => setPage(page + 1)}>Sau</button></nav></section>}</>}
  </fieldset>
  {modal && <Modal title={modal === 'category' ? 'Thiết lập cự ly' : 'Phân công nhân sự'} busy={busy || stationBusy} onClose={() => setModal('')}><form onSubmit={saveModal}><div className="runner-fields">{modal === 'category' ? [['name','Tên cự ly','text'],['code','Mã cự ly','text'],['distance','Quãng đường (km)','number'],['price','Giá vé (VNĐ)','number'],['quotaTotal','Tổng số suất','number'],['minAge','Tuổi tối thiểu (tùy chọn)','number'],['cutOffTimeMinutes','Cut-off (phút, tùy chọn)','number']].map(([key,label,type]) => <label key={key}>{label}<input type={type} required={!['minAge','cutOffTimeMinutes'].includes(key)} min={key === 'cutOffTimeMinutes' ? 1 : 0} step={key === 'distance' ? '0.01' : '1'} value={category[key]} onChange={e => setCategory({ ...category, [key]: e.target.value })} /></label>) : <>
    <label>Họ tên nhân sự<input required disabled={Boolean(staff._id)} maxLength={120} value={staff.employeeName} onChange={e => setStaff({ ...staff, employeeName: e.target.value })} /></label>
    <label>Vai trò<select disabled={busy || stationBusy} value={staff.accountType} onChange={e => setStaff({ ...staff, accountType: e.target.value, stationId: '', locationName: '' })}>{Object.entries(roles).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label className="field-wide">{staff.accountType === 'MEDICAL' ? 'Email tài khoản (bắt buộc với Y tế)' : 'Email tài khoản (không bắt buộc)'}<input type="email" required={staff.accountType === 'MEDICAL'} disabled={Boolean(staff._id)} value={staff.email} onChange={e => setStaff({ ...staff, email: e.target.value })} /></label>
    {staff.accountType === 'MEDICAL' && <p className="field-wide">Y tế dùng tài khoản cá nhân đang hoạt động để vào trạm.{staff._id && !staff.email && ' Phân công cũ chưa có tài khoản: Chủ giải cần tạo phân công mới bằng email.'}</p>}
    {stationKinds.isStationRole(staff.accountType) ? <StationPicker role={staff.accountType} value={staff.stationId || ''} endpoint={endpoint + '/stations'} disabled={busy} onBusyChange={setStationBusy} onChange={station => setStaff(current => ({ ...current, stationId: station?._id || '', locationName: station?.name || '' }))} /> : <label className="field-wide">Vị trí phân công<input maxLength={150} value={staff.locationName} onChange={e => setStaff({ ...staff, locationName: e.target.value })} /></label>}
    <AssignmentTasksField value={staff.tasksText || ''} onChange={tasksText => setStaff({ ...staff, tasksText })} disabled={busy || stationBusy} />
  </>}</div>{formError && <p role="alert" className="notice notice-error">{formError}</p>}<div className="form-bottom"><button className="button-primary" disabled={busy || stationBusy}>{busy ? 'Đang lưu...' : modal === 'category' ? 'Lưu cự ly' : staff._id ? 'Lưu phân công' : 'Tạo phân công'}</button></div></form></Modal>}
  </div>;
}
