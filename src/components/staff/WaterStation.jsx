'use client';
import { useEffect, useState } from 'react';
import { CupSoda, HeartPulse } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { useStation } from './StationShell';
import { SUPPLIES, LEVELS } from '../../lib/staffSupplies.cjs';
import styles from './WaterStation.module.css';

export function WaterInventory({ editable = false }) {
  const { request, raceOps } = useStaff(), { submit, sentRevision, pending } = useStation();
  const [stations, setStations] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true, loading = false, nextAt = 0;
    async function load() {
      if (loading || document.hidden || !navigator.onLine || Date.now() < nextAt) return;
      loading = true;
      try { const result = await request('/water'); if (alive) { setStations(result.stations); setError(''); } }
      catch (e) { if (alive) setError('Chưa làm mới kho: ' + e.message); nextAt = Date.now() + (e.retryAfterMs ?? 10000); }
      finally { loading = false; }
    }
    load(); const timer = setInterval(load, 10000); window.addEventListener('online', load); document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('online', load); document.removeEventListener('visibilitychange', load); };
  }, [request, sentRevision]);
  async function change(item, level) {
    setBusy(true);
    try { await submit('/reports', { kind: 'SUPPLY', payload: { item, level } }); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <section className={styles.inventory} aria-label={editable ? 'Bảng kho tiếp nước' : 'Kho tất cả trạm nước'}>
    <div className={styles.heading}><CupSoda aria-hidden="true" size={32} /><div><p>TIẾP TẾ TRÊN ĐƯỜNG CHẠY</p><h2>{editable ? 'Giữ đầy từng ly nước' : 'Kho tất cả trạm nước'}</h2></div></div>
    <p>{editable ? 'Chạm một mức để báo kho. Hết Nước hoặc Đá lạnh sẽ báo khẩn mức cao tới Phòng điều hành.' : 'Mức mới nhất theo giờ người trực bấm, kể cả khi gửi bù sau mất sóng.'}</p>
    {error && <p role="alert">{error}</p>}
    {!stations ? <p role="status">Đang đọc bảng kho…</p> : !stations.length ? <p>Chưa có trạm nước.</p> : stations.map(station => <article key={station._id} className={styles.station}>
      <h3>{station.name} · km {station.km}</h3><p className={styles.estimate}>Còn khoảng <strong>{station.remainingEstimate}</strong> người chưa qua trạm</p><p>Ước theo điểm danh, trừ người đã kết thúc và lượt checkpoint từ km trạm trở đi. Chưa có ghi nhận checkpoint thì chưa trừ người đã qua.</p>
      <div className={styles.grid}>{Object.entries(SUPPLIES).map(([item, label]) => {
        const queued = editable ? pending.filter(row => row.path === '/reports' && row.body.kind === 'SUPPLY' && row.body.payload?.item === item).at(-1) : null;
        const level = queued?.body.payload.level || station.supplies[item]?.level;
        return <section className={styles.card} key={item} aria-label={label} data-level={level}>
          <div className={styles.cup} aria-hidden="true"><div className={styles.fill} /></div><h4>{label}</h4><p>{LEVELS[level] || 'Chưa báo'}</p>
          {queued && <p>{queued.state === 'blocked' ? 'Chưa gửi được, xem chi tiết hàng đợi' : 'Đã lưu trên máy, chờ gửi'}</p>}
          {editable && <div className={styles.levels}>{Object.entries(LEVELS).map(([value, text]) => <button key={value} aria-pressed={level === value} disabled={busy || !raceOps.canCreateReport} onClick={() => change(item, value)}>{text}</button>)}</div>}
        </section>;
      })}</div>
    </article>)}
  </section>;
}

export default function WaterStation() {
  const { staff, raceOps } = useStaff(), { submit } = useStation();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  if (staff.accountType !== 'WATER_STATION' || !raceOps?.canCreateReport) return <p role="alert">Bạn không có quyền mở trạm Tiếp nước của giải này.</p>;
  async function help() {
    setBusy(true);
    try { await submit('/reports', { kind: 'URGENT', severity: 'HIGH', payload: { reason: 'Người chạy cần trợ giúp', needsMedical: true } }); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <><WaterInventory editable /><div className={styles.help}><HeartPulse aria-hidden="true" /><div><h3>Cần hỗ trợ tại trạm?</h3><p>Báo tới mọi máy Y tế và Phòng điều hành; vị trí lấy từ phân công.</p><button disabled={busy} onClick={help}>Người chạy cần trợ giúp</button>{error && <p role="alert">{error}</p>}</div></div></>;
}
