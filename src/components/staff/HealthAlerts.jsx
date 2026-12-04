'use client';
import { useEffect, useRef, useState } from 'react';
import { HeartPulse } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { readStaffFeed, upsertStaffRows } from '../../lib/staffFeed.mjs';
import styles from './StationShell.module.css';

export default function HealthAlerts() {
  const { request } = useStaff(), [reports, setReports] = useState([]), [error, setError] = useState('');
  const since = useRef(null);
  useEffect(() => {
    let alive = true, loading = false, nextAt = 0;
    async function load() {
      if (loading || document.hidden || !navigator.onLine || Date.now() < nextAt) return;
      loading = true;
      try { const feed = await readStaffFeed(request, '/health-alerts', 'reports', since.current); if (alive) { setReports(rows => upsertStaffRows(rows, feed.rows)); since.current = feed.since; setError(''); } }
      catch (e) { if (alive) setError(e.message); nextAt = Date.now() + (e.retryAfterMs ?? 10000); }
      finally { loading = false; }
    }
    load(); const timer = setInterval(load, 10000); document.addEventListener('visibilitychange', load); window.addEventListener('online', load);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', load); window.removeEventListener('online', load); };
  }, [request]);
  const open = reports.filter(row => row.status !== 'CLOSED');
  return <section className={styles.panel} aria-label="Báo cần Y tế" aria-live="polite"><h3><HeartPulse aria-hidden="true" />Báo cần Y tế</h3>
    {error && <p role="alert">Chưa đọc được báo cần Y tế: {error}</p>}
    {open.length ? open.map(row => <article key={row._id}><h4>{row.payload?.reason || 'Người chạy cần trợ giúp'}</h4><p>{row.stationName || 'Trạm chưa xác định'}{row.stationKm != null && ` · km ${row.stationKm}`}{row.payload?.location && ` · ${row.payload.location}`}</p><time dateTime={row.occurredAt || row.createdAt}>{new Date(row.occurredAt || row.createdAt).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</time><p>{row.status === 'ACKNOWLEDGED' ? 'Phòng điều hành đã nhận' : 'Phòng điều hành chưa nhận'}</p></article>) : <p>Chưa có báo cần Y tế đang mở.</p>}
  </section>;
}
