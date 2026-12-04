'use client';
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Droplets, HeartPulse, Timer, MapPinCheck, Megaphone, HandHelping, RadioTower, TriangleAlert, Flag, Moon, Sun } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { createStaffQueue } from '../../lib/staffQueue.mjs';
import { readStaffFeed, upsertStaffRows } from '../../lib/staffFeed.mjs';
import styles from './StationShell.module.css';
import HealthAlerts from './HealthAlerts';
import AssignedTasks from './AssignedTasks';

const Context = createContext(null);
export const useStation = () => useContext(Context);
const identities = {
  WATER_STATION: ['N', Droplets, 'Trạm nước', 'Cảm ơn bạn giữ nhịp cho mọi người chạy'],
  MEDICAL: ['Y', HeartPulse, 'Trạm y tế', 'An toàn của người chạy nằm trong tay bạn'],
  TIMING: ['G', Timer, 'Vạch đích', 'Mỗi giây đều đáng giá'],
  CHECKPOINT: ['K', MapPinCheck, 'Trạm kiểm soát', 'Không ai bị bỏ lại trên đường'],
  MARSHAL: ['Đ', Megaphone, 'Điều phối', 'Bạn là đôi mắt của đường chạy'],
  VOLUNTEER: ['H', HandHelping, 'Hỗ trợ chung', 'Cảm ơn bạn có mặt hôm nay'],
};

export default function StationShell({ children, registerQueue }) {
  const fieldId = useId();
  const { event, staff, raceOps = {}, request, responseMeta } = useStaff();
  const role = staff.accountType, accountId = staff.id, eventId = event._id;
  const pathname = usePathname();
  const identityRole = pathname?.endsWith('/medical') && ['MEDICAL', 'EVENT_ADMIN'].includes(role) ? 'MEDICAL'
    : pathname?.endsWith('/timing') && ['TIMING', 'EVENT_ADMIN'].includes(role) ? 'TIMING' : role;
  const [letter, Icon, title, greeting] = identities[identityRole] || ['ĐH', RadioTower, 'Phòng điều hành', event.name];
  const [night, setNight] = useState(false), [compact, setCompact] = useState(false), [online, setOnline] = useState(true);
  const [clock, setClock] = useState(null), [pending, setPending] = useState([]), [notice, setNotice] = useState(''), [error, setError] = useState('');
  const [queue, setQueue] = useState(null), [broadcasts, setBroadcasts] = useState([]), [sentRevision, setSentRevision] = useState(0);
  const [lastSent, setLastSent] = useState(null);
  const [kind, setKind] = useState(null), [reason, setReason] = useState(''), [bib, setBib] = useState(''), [busy, setBusy] = useState(false);
  const offset = useRef(0), readSince = useRef(null), requestRef = useRef(request);
  const queueDetails = useRef(null);
  const reportOpener = useRef(null);
  requestRef.current = request;
  useEffect(() => {
    readSince.current = null; setBroadcasts([]); setKind(null); setReason(''); setBib('');
  }, [role]);
  useEffect(() => {
    const greetingKey = `rf_station_greeting:${eventId}:${accountId}`;
    try { setNight(localStorage.getItem('rf_station_night') === '1'); setCompact(sessionStorage.getItem(greetingKey) === '1'); sessionStorage.setItem(greetingKey, '1'); } catch { /* Máy dùng riêng tư vẫn cho trực mà không nhớ giao diện. */ }
    let storage;
    try { storage = localStorage; } catch (e) { setError('Không thể lưu hàng đợi trên máy: ' + e.message); return; }
    const q = createStaffQueue({ storage, eventId, accountId, locks: navigator.locks,
      request: (path, options) => requestRef.current(path, { ...options, expectedAccountId: accountId }), onChange: setPending,
      onSent: (result, row) => { setNotice(row.path === '/checkpoint/passes' ? `${row.body.bibNumber} · ${result.duplicate ? 'Đã qua trạm' : 'Đã gửi lượt qua trạm'}${result.pass?.late ? ' · Qua sau giờ khống chế' : ''}` : 'Đã gửi'); setLastSent({ result, row }); setSentRevision(n => n + 1); navigator.vibrate?.(60); } });
    setQueue(q); registerQueue(q);
    q.resumeAuthenticated().catch(e => setError(e.message));
    const refresh = () => { try { setPending(q.snapshot()); } catch (e) { setError(e.message); } };
    const drain = () => { if (navigator.onLine) q.drain().catch(e => setError(e.message)); };
    const tick = () => {
      const measured = responseMeta.current?.clockOffsetMs;
      if (Number.isFinite(measured)) offset.current = measured;
      setClock(new Date(Date.now() + offset.current)); refresh(); drain();
    };
    const connection = () => { setOnline(navigator.onLine); tick(); };
    setOnline(navigator.onLine); tick();
    const timer = setInterval(tick, 1000);
    window.addEventListener('online', connection); window.addEventListener('offline', connection); window.addEventListener('storage', refresh);
    return () => { q.stop(); registerQueue(null); clearInterval(timer); window.removeEventListener('online', connection); window.removeEventListener('offline', connection); window.removeEventListener('storage', refresh); };
  }, [eventId, accountId, registerQueue, responseMeta]);
  useEffect(() => {
    let alive = true, wake;
    async function acquire() {
      if (document.hidden || !navigator.wakeLock || wake) return;
      try { const lock = await navigator.wakeLock.request('screen'); if (!alive) await lock.release(); else { wake = lock; lock.addEventListener('release', () => { wake = null; }); } } catch { /* Wake lock có thể bị máy từ chối để tiết kiệm pin. */ }
    }
    acquire(); document.addEventListener('visibilitychange', acquire);
    return () => { alive = false; document.removeEventListener('visibilitychange', acquire); wake?.release().catch(() => {}); };
  }, []);
  useEffect(() => {
    if (!raceOps.canReadBroadcasts) return;
    let alive = true, loading = false, nextAt = 0;
    async function load() {
      if (document.hidden || !navigator.onLine || loading || Date.now() < nextAt) return;
      loading = true;
      try { const feed = await readStaffFeed(request, '/broadcasts', 'broadcasts', readSince.current); if (alive) { setBroadcasts(rows => upsertStaffRows(rows, feed.rows)); readSince.current = feed.since; } }
      catch (e) { if (alive) setError('Bảng tin: ' + e.message); nextAt = Date.now() + (e.retryAfterMs ?? 10000); }
      finally { loading = false; }
    }
    load(); const timer = setInterval(load, 10000); document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [request, role, raceOps.canReadBroadcasts, sentRevision]);
  async function submit(path, body) {
    if (!queue) throw Error('Đang chuẩn bị hàng đợi. Vui lòng thử lại.');
    const row = await queue.enqueue(path, body, { clockOffsetMs: offset.current });
    setNotice(`${path === '/checkpoint/passes' ? body.bibNumber + ' · ' : ''}Đã lưu trên máy, chờ gửi (${queue.items().length} mục)`); setError('');
    if (navigator.onLine) queue.drain().catch(e => setError(e.message));
    return row;
  }
  function openReport(nextKind, nextReason, button) {
    reportOpener.current = button;
    setKind(nextKind); setReason(nextReason); setBib('');
  }
  function closeReport() {
    setKind(null); setReason(''); setBib('');
    reportOpener.current?.focus();
  }
  async function sendReport(e) {
    e.preventDefault(); setBusy(true);
    try {
      await submit('/reports', { kind, severity: kind === 'URGENT' ? 'HIGH' : 'LOW',
        ...(bib.trim() ? { bibNumber: bib.trim().toUpperCase() } : {}), payload: { reason: reason.trim() } });
      closeReport();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const toggleNight = () => { const value = !night; setNight(value); try { localStorage.setItem('rf_station_night', value ? '1' : '0'); } catch { /* Đổi thủ công vẫn có hiệu lực khi không lưu được lựa chọn. */ } };
  const blockedCount = pending.filter(row => row.state === 'blocked').length;
  return <Context.Provider value={{ submit, queue, pending, lastSent, sentRevision, clockOffsetMs: offset.current, tappedAt: () => new Date(Date.now() + offset.current).toISOString() }}>
    <section className={styles.shell} data-night={night} data-station={identities[identityRole] ? identityRole : 'OPS'}>
      <header className={styles.header}>
        <div className={styles.brand}><Icon aria-hidden="true" size={30} /><span className={styles.letter}>{letter}</span><div><p>{staff.assignment?.locationName || title}{typeof staff.assignment?.km === 'number' && ` · km ${staff.assignment.km}`}</p><h2>{title} · {event.name}</h2></div></div>
        {!compact && <p>{greeting}</p>}
        <div className={styles.toolbar}><span>{staff.employeeName}</span><time>{clock?.toLocaleTimeString('vi-VN') || 'Đang đồng bộ giờ'}</time><strong>{online ? 'Có mạng' : 'Mất mạng'} · {pending.length} báo cáo chờ gửi</strong><button onClick={toggleNight}>{night ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}{night ? 'Chế độ sáng' : 'Chế độ tối'}</button></div>
        {!Number.isFinite(responseMeta.current?.clockOffsetMs) && <p>Chưa đo được độ lệch đồng hồ server.</p>}
      </header>
      <div className={styles.content}>
        <div role="status" aria-live="polite" aria-atomic="true">{notice}</div>{error && <p role="alert">{error}</p>}
        {event.status === 'COMPLETED' && <p>Cảm ơn bạn đã đồng hành cùng ngày đua. Các quyền còn lại tuân theo thời hạn của giải.</p>}
        {!!blockedCount && <p role="alert">Có {blockedCount} mục lỗi cần xử lý. Các mục khác vẫn tiếp tục gửi. <button onClick={() => { if (queueDetails.current) { queueDetails.current.open = true; queueDetails.current.querySelector('summary')?.focus(); } }}>Mở chi tiết</button></p>}
        {!!pending.length && <details ref={queueDetails} className={styles.panel}><summary>Kiểm tra {pending.length} mục chờ gửi</summary><ul>{pending.map(row => <li key={row.clientId}><strong>{row.path}</strong> · {row.state === 'blocked' ? 'Cần xử lý thủ công' : row.state === 'sending' ? 'Đang gửi' : 'Chờ gửi'}{row.error && <p>{row.error.status} {row.error.code} · {row.error.message}{row.error.details && <span> · Chi tiết: {JSON.stringify(row.error.details)}</span>}</p>}{row.error?.status === 401 && <p>Đăng nhập lại đúng tài khoản để tiếp tục.</p>}{row.error?.status === 403 && <p>Đã mất quyền. Liên hệ ban tổ chức.</p>}{row.error?.status === 409 && <p>Không tự xác nhận hoặc ghi đè. Kiểm tra dữ liệu mới trước khi tạo lệnh khác.</p>}<button onClick={async () => { if (window.confirm('Bỏ mục chờ gửi này? Mục đã gửi có thể đã được server lưu.')) { try { await queue.discard(row.clientId); } catch (e) { setError(e.message); } } }}>Bỏ mục chờ gửi</button></li>)}</ul></details>}
        {role === 'MEDICAL' && raceOps.canCreateReport && <HealthAlerts />}
        {(broadcasts.length > 0 || role === 'VOLUNTEER') && <section className={styles.panel} aria-label="Bảng tin điều hành"><h3>Bảng tin điều hành</h3>{!broadcasts.length && <p>Chưa có bảng tin mới từ Phòng điều hành.</p>}{[...broadcasts].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(item => <article key={item._id}><p>{item.message}</p>{item.read ? <strong>Đã đọc</strong> : <button disabled={pending.some(row => row.path === `/broadcasts/${item._id}/read`)} onClick={() => submit(`/broadcasts/${item._id}/read`, {}).catch(e => setError(e.message))}>Đã đọc</button>}</article>)}</section>}
        {identityRole !== 'MEDICAL' && <div className={styles.actions}><button disabled={!raceOps.canCreateReport} onClick={e => openReport('URGENT', '', e.currentTarget)}><TriangleAlert aria-hidden="true" />Báo khẩn</button>{identities[role] && <><button disabled={!raceOps.canCreateReport} onClick={e => openReport('DNF_PENDING', '', e.currentTarget)}>Người chạy bỏ cuộc</button><button disabled={!raceOps.canCreateReport} onClick={e => openReport('SWEEP', 'Xe chốt cuối đã qua', e.currentTarget)}><Flag aria-hidden="true" />Xe chốt cuối đã qua</button></>}</div>}
        {kind && identityRole !== 'MEDICAL' && <form className={styles.panel} aria-label="Gửi báo cáo trạm" onSubmit={sendReport}><h3>{kind === 'URGENT' ? 'Báo khẩn tới Phòng điều hành' : kind === 'DNF_PENDING' ? 'DNF chờ Chủ giải xác nhận' : 'Xe chốt cuối đã qua trạm'}</h3><label>BIB{kind === 'DNF_PENDING' ? ' (bắt buộc)' : ' (nếu biết)'}<input required={kind === 'DNF_PENDING'} maxLength={30} value={bib} onChange={e => setBib(e.target.value)} /></label><div><label htmlFor={`${fieldId}-0`}>Lý do</label><textarea id={`${fieldId}-0`} required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></div><div className={styles.actions}><button disabled={busy}>Lưu báo cáo</button><button type="button" onClick={closeReport}>Hủy</button></div></form>}
        {role === 'MEDICAL' && <button disabled={!raceOps.canCreateReport} onClick={() => submit('/reports', { kind: 'SWEEP', payload: { reason: 'Xe chốt cuối đã qua' } }).catch(e => setError(e.message))}><Flag aria-hidden="true" />Xe chốt cuối đã qua</button>}
        <AssignedTasks />
        {children}
      </div>
    </section>
  </Context.Provider>;
}
