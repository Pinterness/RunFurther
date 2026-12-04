'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { API_BASE_URL, readApiJson } from '../../lib/apiUrl';
import { staffResponseMetadata, staffResponseError } from '../../lib/staffResponse.mjs';
import './staff.css';
import StationShell from './StationShell';
import { staffCapabilities, staffStationScreens, keepStaffSession } from '../../lib/staffNavigation.mjs';
import stationStyles from './StationShell.module.css';
import { logoutAccount } from '../site/accountLogout.mjs';

export const staffRoleNames = { EVENT_ADMIN: 'Chủ giải', STAFF_MANAGER: 'Quản lý nhân sự', CHECKIN: 'Điểm danh', RACE_KIT: 'Phát race kit', CHECKPOINT: 'Trạm kiểm soát', MARSHAL: 'Điều phối đường chạy', WATER_STATION: 'Tiếp nước', TIMING: 'Tính giờ', MEDICAL: 'Y tế', VOLUNTEER: 'Hỗ trợ chung' };
const Context = createContext(null);
export const useStaff = () => useContext(Context);
export const canCheckin = role => ['EVENT_ADMIN', 'STAFF_MANAGER', 'CHECKIN'].includes(role);
export const canIssueKit = role => ['EVENT_ADMIN', 'STAFF_MANAGER', 'RACE_KIT'].includes(role);

export default function StaffPortal({ eventSlug, children }) {
  const router = useRouter();
  const [data, setData] = useState(null), [eventId, setEventId] = useState(null), [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const responseMeta = useRef(null);
  const queueRef = useRef(null), identityRef = useRef(null);
  // Mất quyền trạm vẫn cần nhớ loại phiên để nút thoát đăng xuất đúng tài khoản site.
  const authKind = useRef(null);
  const registerQueue = useCallback(queue => { if (queue) queueRef.current = queue; }, []);
  const request = useCallback(async (path, options = {}, id = eventId) => {
    let stored;
    try { stored = JSON.parse(sessionStorage.getItem('rf_staff') || 'null'); } catch { sessionStorage.removeItem('rf_staff'); }
    const pin = stored?.eventId === id ? stored.loginCode : null;
    const token = localStorage.getItem('rf_token');
    const { expectedAccountId, ...fetchOptions } = options;
    const credential = pin ? `pin:${pin}` : `token:${token}`;
    if (expectedAccountId && (identityRef.current?.id !== expectedAccountId || identityRef.current?.credential !== credential)) {
      throw Object.assign(Error('Tài khoản đã thay đổi. Đăng nhập lại đúng tài khoản để gửi hàng đợi.'), { status: 401 });
    }
    if (!pin && !token) throw Object.assign(new Error('Vui lòng đăng nhập nhân sự cho giải này.'), { status: 401 });
    authKind.current = pin ? 'pin' : 'bearer';
    const startedAt = Date.now();
    // Header Date phải mới để thao tác mất sóng không dùng độ lệch từ phản hồi cache.
    const response = await fetch(`${API_BASE_URL}/staff/events/${id}${path}`, { ...fetchOptions, cache: 'no-store', headers: {
      'Content-Type': 'application/json', ...(pin ? { 'x-login-code': pin } : { Authorization: 'Bearer ' + token }),
    } });
    const metadata = staffResponseMetadata(response, startedAt);
    responseMeta.current = { ...metadata, clockOffsetMs: metadata.clockOffsetMs ?? responseMeta.current?.clockOffsetMs ?? null };
    let result;
    try { result = await readApiJson(response); } catch (error) { throw Object.assign(error, metadata); }
    if (!response.ok) {
      if (response.status === 401) { queueRef.current?.stop(); identityRef.current = null; if (pin) sessionStorage.removeItem('rf_staff'); setData(null); setError('Mã truy cập đã hết hiệu lực. Vui lòng đăng nhập lại.'); }
      throw staffResponseError(response, result, metadata);
    }
    if (path === '/session') identityRef.current = { id: result.staff?.id, credential };
    return result;
  }, [eventId]);
  useEffect(() => {
    const abort = new AbortController();
    setData(null); setEventId(null); setError(''); identityRef.current = null; authKind.current = null; responseMeta.current = null;
    (async () => {
      const response = await fetch(`${API_BASE_URL}/events/${encodeURIComponent(eventSlug)}`, { signal: abort.signal });
      const result = await readApiJson(response);
      if (!response.ok || !result.event) throw Error(result.message || 'Không tìm thấy giải.');
      setEventId(result.event._id);
    })().catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [eventSlug, refresh]);
  useEffect(() => {
    if (!eventId) return;
    const abort = new AbortController();
    async function load() {
      if (document.hidden) return;
      try { const result = await request('/session', { signal: abort.signal }); if (!abort.signal.aborted) { setData(result); setError(''); } }
      catch (e) { if (!abort.signal.aborted) { if (!keepStaffSession(e)) { queueRef.current?.stop(); identityRef.current = null; setData(null); } setError(e.message); } }
    }
    load(); const timer = setInterval(load, 60000);
    window.addEventListener('focus', load);
    return () => { abort.abort(); clearInterval(timer); window.removeEventListener('focus', load); };
  }, [eventId, request, refresh]);
  const reload = useCallback(() => setRefresh(n => n + 1), []);
  const base = `/events/${eventSlug}/staff`;
  const role = data?.staff?.accountType;
  const hasGrace = !data?.operational && (data?.raceOps?.canEditFinish || data?.raceOps?.canCloseMedical);
  const usesShell = ['EVENT_ADMIN', 'STAFF_MANAGER', 'TIMING', 'MEDICAL', 'WATER_STATION', 'CHECKPOINT', 'MARSHAL', 'VOLUNTEER'].includes(role);
  const { canTime, canOps } = staffCapabilities(data || {});
  return <main className={`staff-workspace ${usesShell ? stationStyles.workspace : ''}`}>
    <header className="staff-topbar"><Link href={base}>RunFurther · Nhân sự</Link><button className="quiet-button" onClick={async () => {
      const bearer = authKind.current === 'bearer';
      try {
        const lastQueue = queueRef.current;
        const queue = lastQueue?.eventId === eventId && (!data?.staff?.id || lastQueue.accountId === data.staff.id) ? lastQueue : null;
        if (bearer ? !window.confirm('Thoát sẽ đăng xuất tài khoản RunFurther trên máy này và xóa hàng đợi.') : queue?.items().length && !window.confirm('Còn mục chưa gửi. Thoát sẽ xóa hàng đợi trên máy của tài khoản này. Bạn vẫn muốn thoát?')) return;
        if (queue) { queue.stop(); await queue.clear(); }
      } catch (e) { setError(e.message); return; }
      if (bearer) logoutAccount();
      identityRef.current = null;
      sessionStorage.removeItem('rf_staff'); setData(null); router.replace(`/events/${eventSlug}/staff-login`);
    }}>Thoát cổng nhân sự</button></header>
    {error && data && <p role="alert" className="notice">Chưa kiểm tra lại được phiên trực: {error}</p>}
    {error && !data ? <section className="staff-panel"><h1>Chưa thể mở cổng nhân sự</h1><p role="alert">{error}</p><div className="staff-actions"><button className="quiet-button" onClick={reload}>Thử lại</button><Link className="button-primary" href={`/events/${eventSlug}/staff-login`}>Đăng nhập nhân sự</Link></div></section> : !data ? <p role="status">Đang kiểm tra phân công...</p> : <>
      <div className="staff-heading"><p>{data.event.name}</p><h1>{data.staff.employeeName}</h1><p>{staffRoleNames[role] || role}</p></div>
      <nav className="staff-actions" aria-label="Nghiệp vụ nhân sự"><Link className="quiet-button" href={base}>Phân công của tôi</Link>{data.operational && canCheckin(role) && <Link className="quiet-button" href={base + '/checkin'}>Điểm danh</Link>}{data.operational && canIssueKit(role) && <Link className="quiet-button" href={base + '/race-kit'}>Phát race kit</Link>}{canTime && staffStationScreens.includes('timing') && <Link className="quiet-button" href={base + '/timing'}>Tính giờ</Link>}{canOps && <Link className="quiet-button" href={base + '/ops'}>Phòng điều hành</Link>}</nav>
      {role === 'WATER_STATION' && data.raceOps?.canCreateReport && <nav className="staff-actions" aria-label="Màn trạm tiếp nước"><Link className="quiet-button" href={base + '/water'}>Tiếp nước</Link></nav>}
      {role === 'CHECKPOINT' && data.raceOps?.canCreateCheckpointPass && <nav className="staff-actions" aria-label="Màn trạm kiểm soát"><Link className="quiet-button" href={base + '/checkpoint'}>Kiểm soát</Link></nav>}
      {['EVENT_ADMIN', 'MEDICAL'].includes(role) && data.raceOps?.canReadMedical && <nav className="staff-actions" aria-label="Màn trạm y tế"><Link className="quiet-button" href={base + '/medical'}>Y tế</Link></nav>}
      {role === 'MARSHAL' && data.raceOps?.canCreateReport && <nav className="staff-actions" aria-label="Màn trạm điều phối"><Link className="quiet-button" href={base + '/marshal'}>Điều phối</Link></nav>}
      {role === 'VOLUNTEER' && data.raceOps?.canCreateReport && <nav className="staff-actions" aria-label="Màn trạm hỗ trợ"><Link className="quiet-button" href={base + '/support'}>Hỗ trợ chung</Link></nav>}
      {hasGrace && <p role="status" className="notice">Giải đã kết thúc. Bạn chỉ còn quyền {[data.raceOps.canEditFinish && 'sửa giờ về đích', data.raceOps.canCloseMedical && 'đóng ca y tế'].filter(Boolean).join(' và ')} trong thời hạn 72 giờ. Điểm danh và phát race kit đã khóa.</p>}
      {!data.operational && !hasGrace ? <p role="alert" className="notice notice-error">Giải chưa mở, đã hủy hoặc kết thúc. Các thao tác đã khóa.</p> : <Context.Provider value={{ ...data, request, reload, base, responseMeta, canTime, canOps }}>{usesShell ? <StationShell key={`${eventId}:${data.staff.id}`} registerQueue={registerQueue}>{children}</StationShell> : children}</Context.Provider>}
    </>}
  </main>;
}
