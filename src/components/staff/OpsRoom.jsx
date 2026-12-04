'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { RadioTower, Flag, TriangleAlert, Volume2 } from 'lucide-react';
import { useStaff, staffRoleNames } from './StaffPortal';
import { useStation } from './StationShell';
import { readStaffFeed, upsertStaffRows } from '../../lib/staffFeed.mjs';
import { canConfirmDnf, filterOpsReports, latestSweep, newUrgentReports, opsTotals, reportHandling, isUrgentReport } from '../../lib/staffOps.mjs';
import { WaterInventory } from './WaterStation';
import CheckpointReview from './CheckpointReview';
import { STATION_KINDS } from '../../lib/stationKinds.cjs';
import styles from './OpsRoom.module.css';

const kindNames = { URGENT: 'Báo khẩn', SUPPLY: 'Tiếp tế', INCIDENT: 'Sự cố', NOTE: 'Ghi chú', DNF_PENDING: 'Bỏ cuộc (DNF) chờ xác nhận', SWEEP: 'Xe chốt cuối' };
const severityNames = { HIGH: 'Cao', MEDIUM: 'Vừa', LOW: 'Thấp' };
const statusNames = { OPEN: 'Chưa nhận', ACKNOWLEDGED: 'Đã nhận', CLOSED: 'Đã đóng' };

function RouteStrip({ stations, reports }) {
  const sorted = [...stations].sort((a, b) => a.km - b.km), maxKm = Math.max(1, ...stations.map(row => row.km));
  const sweep = latestSweep(reports), sweepStation = stations.find(row => row._id === sweep?.stationId);
  const height = 100 + stations.length * 48;
  return <section className={styles.panel} aria-label="Sơ đồ tuyến đường"><h3><RadioTower aria-hidden="true" />Tuyến đường và các trạm</h3>
    {stations.length ? <svg className={styles.route} viewBox={`0 0 800 ${height}`} fill="currentColor" role="img" aria-label="Dải km các trạm, báo khẩn chưa nhận và vị trí xe chốt cuối">
      <line x1="50" x2="750" y1="30" y2="30" stroke="currentColor" strokeWidth="3" /><text x="30" y="16">0 km</text><text x="690" y="16">{maxKm} km</text>
      {sorted.map((station, i) => {
        const theme = STATION_KINDS[station.kind], x = 50 + 700 * station.km / maxKm, y = 80 + i * 48;
        const alert = reports.some(row => row.stationId === station._id && isUrgentReport(row));
        return <g key={station._id}><line x1={x} x2={x} y1="30" y2={y} stroke="currentColor" strokeDasharray="4 6" opacity=".5" /><circle cx={x} cy="30" r="9" fill={theme?.button || '#263426'} stroke="currentColor" strokeWidth="2" className={alert ? styles.blink : undefined} /><rect x="12" y={y - 22} width="776" height="38" rx="8" className={styles.routeRow} /><circle cx="35" cy={y - 3} r="16" fill={theme?.button || '#263426'} /><text x="35" y={y + 3} fill={theme?.foreground || '#fff'} textAnchor="middle" fontWeight="800">{theme?.letter || 'ĐH'}</text><text x="62" y={y + 3} fill="currentColor">{station.name} · km {station.km}{alert ? ' · BÁO KHẨN chưa nhận' : ''}{sweep?.stationId === station._id ? ' · Xe chốt cuối đã qua' : ''}</text></g>;
      })}
      {sweepStation && <g aria-label={`Xe chốt cuối đã qua ${sweepStation.name}`}><path d={`M ${50 + 700 * sweepStation.km / maxKm} 25 v-18 l18 6 -18 6`} stroke="currentColor" fill="currentColor" /></g>}
    </svg> : <p>Chưa có trạm trên tuyến. Liên hệ người quản lý phân công.</p>}
    <ul className={styles.legend}>{sorted.map(station => <li key={station._id}><strong>{STATION_KINDS[station.kind]?.letter}</strong> · {station.name} · km {station.km}{reports.some(row => row.stationId === station._id && isUrgentReport(row)) && ' · Báo khẩn chưa nhận'}</li>)}</ul>
    <p><Flag aria-hidden="true" />{sweepStation ? `Xe chốt cuối đã qua ${sweepStation.name} · km ${sweepStation.km}` : sweep ? 'Đã nhận báo cáo xe chốt cuối; chưa xác định được trạm trên sơ đồ.' : 'Chưa có báo cáo xe chốt cuối.'}</p>
  </section>;
}

export default function OpsRoom() {
  const session = useStaff(), station = useStation();
  const allowed = ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(session.staff.accountType) && session.raceOps?.canReadReports;
  if (!allowed) return <p role="alert">Bạn không có quyền mở Phòng điều hành của giải này.</p>;
  return <OpsContent session={session} station={station} />;
}

function OpsContent({ session, station }) {
  const fieldId = useId();
  const { request, raceOps } = session, { submit, sentRevision } = station;
  const [reports, setReports] = useState([]), [stations, setStations] = useState([]), [stats, setStats] = useState(null);
  const [error, setError] = useState(''), [filterStation, setFilterStation] = useState(''), [severity, setSeverity] = useState('');
  const [message, setMessage] = useState(''), [audience, setAudience] = useState('ALL'), [busy, setBusy] = useState(false), [sound, setSound] = useState(false);
  const [actionPending, setActionPending] = useState(new Set());
  const rowsRef = useRef([]), since = useRef(null), audio = useRef(null);
  const refreshRef = useRef(null), originalTitle = useRef(null);
  const urgentCount = reports.filter(isUrgentReport).length;
  useEffect(() => { originalTitle.current = document.title; return () => { document.title = originalTitle.current; audio.current?.close().catch(() => {}); }; }, []);
  useEffect(() => { if (originalTitle.current) document.title = urgentCount ? `(${urgentCount}) BÁO KHẨN · ${session.event.name}` : originalTitle.current; }, [urgentCount, session.event.name]);
  useEffect(() => {
    // Cờ đang tải riêng cho từng lần chạy effect: dùng chung ref thì lần chạy lại (StrictMode, đổi request) gặp cờ của lần cũ và bỏ lượt tải đầu, Phòng điều hành trống 10 giây.
    let alive = true, loading = false, nextAt = 0;
    async function load() {
      if (!alive || document.hidden || !navigator.onLine || loading || Date.now() < nextAt) return;
      loading = true;
      try {
        const feed = await readStaffFeed(request, '/reports', 'reports', since.current);
        if (!alive) return;
        const merged = upsertStaffRows(rowsRef.current, feed.rows);
        if (newUrgentReports(rowsRef.current, merged).length && audio.current?.state === 'running') {
          try { const oscillator = audio.current.createOscillator(), gain = audio.current.createGain(); oscillator.connect(gain); gain.connect(audio.current.destination); gain.gain.value = .12; oscillator.frequency.value = 880; oscillator.start(); oscillator.stop(audio.current.currentTime + .3); } catch { setSound(false); }
        }
        rowsRef.current = merged; since.current = feed.since; setReports(merged);
        const result = await request('/race-ops/stats');
        if (!alive) return;
        if (!Array.isArray(result.categories) || result.startedBasis !== 'CHECKED_IN_WITH_START_GUN') throw Error('Số liệu không đúng hợp đồng thống kê ngày đua.');
        setStats(result); setError('');
      } catch (e) { if (alive) setError('Chưa làm mới dữ liệu: ' + e.message); nextAt = Date.now() + (e.retryAfterMs ?? 10000); }
      finally { loading = false; }
    }
    refreshRef.current = load;
    load(); const timer = setInterval(load, 10000); document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [request]);
  useEffect(() => { if (sentRevision) { setActionPending(new Set()); refreshRef.current?.(); } }, [sentRevision]);
  useEffect(() => {
    let alive = true;
    request('/stations').then(result => { if (alive) setStations(result.stations); }).catch(e => { if (alive) setError('Sơ đồ tuyến: ' + e.message); });
    return () => { alive = false; };
  }, [request]);
  async function enableSound() {
    try { const Audio = window.AudioContext || window.webkitAudioContext; if (!Audio) throw Error('Trình duyệt không hỗ trợ âm báo.'); audio.current ||= new Audio(); await audio.current.resume(); setSound(audio.current.state === 'running'); }
    catch (e) { setError(e.message + ' Báo khẩn vẫn hiện bằng chữ và tiêu đề tab.'); }
  }
  async function action(report, verb) {
    if (verb === 'confirm-dnf' && !window.confirm(`Xác nhận BIB ${report.bibNumber || 'chưa rõ'} bỏ cuộc? Kết quả sẽ chuyển sang DNF.`)) return;
    setActionPending(rows => new Set(rows).add(report._id));
    try { await submit(`/reports/${report._id}/${verb}`, {}); }
    catch (e) { setActionPending(rows => { const copy = new Set(rows); copy.delete(report._id); return copy; }); setError(e.message); }
  }
  async function sendBroadcast(e) {
    e.preventDefault(); setBusy(true);
    try { await submit('/broadcasts', { message: message.trim(), audience: audience === 'ALL' ? 'ALL' : [audience] }); setMessage(''); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const totals = stats ? opsTotals(stats) : null, pendingDnf = reports.filter(row => row.kind === 'DNF_PENDING' && row.status !== 'CLOSED');
  const renderReport = report => <article className={styles.report} key={report._id} data-report-id={report._id}>
    <div><h4>{report.kind === 'URGENT' && <TriangleAlert aria-hidden="true" />}{kindNames[report.kind] || report.kind} · {statusNames[report.status]}</h4><p>{stations.find(row => row._id === report.stationId)?.name || 'Trạm chưa có tên'} · Mức {severityNames[report.severity]}{report.bibNumber && ` · BIB ${report.bibNumber}`}</p><time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString('vi-VN')}</time><p>{typeof report.payload?.reason === 'string' ? report.payload.reason : typeof report.payload?.message === 'string' ? report.payload.message : 'Xem chi tiết báo cáo'}</p>{report.payload && <details><summary>Chi tiết báo cáo</summary><pre>{JSON.stringify(report.payload, null, 2)}</pre></details>}</div>
    <div>{reportHandling(report).map(line => <p key={line}>{line}</p>)}<div className={styles.actions}>{report.status === 'OPEN' && <button disabled={!raceOps.canManageReports || actionPending.has(report._id)} onClick={() => action(report, 'ack')}>Đã nhận</button>}{report.status !== 'CLOSED' && <button disabled={!raceOps.canManageReports || actionPending.has(report._id)} onClick={() => action(report, 'close')}>{report.kind === 'DNF_PENDING' ? 'Đóng báo cáo, không xác nhận DNF' : 'Đóng'}</button>}{report.kind === 'DNF_PENDING' && report.status !== 'CLOSED' && canConfirmDnf(session) && <button disabled={actionPending.has(report._id)} onClick={() => action(report, 'confirm-dnf')}>Xác nhận DNF</button>}</div></div>
  </article>;
  return <div className={styles.room}>
    <div className={styles.heading}><div><p>ĐIỀU HÀNH NGÀY ĐUA</p><h2>Phòng điều hành</h2></div><button onClick={enableSound} disabled={sound}><Volume2 aria-hidden="true" />{sound ? 'Âm báo đã bật' : 'Bật âm báo'}</button></div>
    {error && <p role="alert">{error}</p>}
    <p role="status" aria-live="polite">{urgentCount ? `${urgentCount} báo khẩn chưa nhận` : 'Không có báo khẩn chưa nhận'}. {sound ? 'Âm báo sẵn sàng.' : 'Bật âm báo để nghe báo khẩn mới.'}</p>
    {totals ? <section aria-label="Thống kê ngày đua"><div className={styles.metrics}><div className={styles.onCourse}><p>Còn trên đường · ước tính</p><strong>{totals.onCourse.toLocaleString('vi-VN')}</strong></div>{[['Đã xuất phát', totals.started], ['Đã về đích', totals.finished], ['Bỏ cuộc (DNF) đã xác nhận', totals.dnf], ['Truất quyền (DQ)', totals.dq], ['Bỏ cuộc (DNF) chờ xác nhận', totals.dnfPending], ['Lần về đích chưa rõ BIB', totals.unassignedFinishCount]].map(([label, number]) => <div key={label}><p>{label}</p><strong>{number.toLocaleString('vi-VN')}</strong></div>)}</div><p>Đã xuất phát = người đã điểm danh và có súng áp dụng, loại DNS. Còn trên đường = đã xuất phát − về đích − Bỏ cuộc (DNF) đã xác nhận − Truất quyền (DQ). Bỏ cuộc (DNF) chờ xác nhận chưa bị trừ; lần về đích chưa rõ BIB chưa tính vào số người về đích.</p><p>Cập nhật thống kê: <time dateTime={stats.asOf}>{new Date(stats.asOf).toLocaleTimeString('vi-VN')}</time> · Thăm dò mỗi 10 giây khi tab hiển thị.</p><div className={styles.categories}>{stats.categories.map(category => <article className={styles.panel} key={category.categoryId}><h3>{category.name} · {category.distance} km</h3><p>Còn trên đường · ước tính: <strong>{category.onCourse}</strong></p><p>Điểm danh {category.checkedIn} · Xuất phát {category.started} · Về đích {category.finished} · DNF {category.dnf} · DQ {category.dq ?? 0} · Chờ duyệt {category.dnfPending}</p><p>Giờ khống chế: {category.cutOffTimeMinutes ?? 'Chưa đặt'}{category.cutOffTimeMinutes != null && ' phút'}</p>{category.waves.map(wave => <p key={wave.wave}>Đợt {wave.wave || 'không chia đợt'} · Còn {wave.onCourse} · Xuất phát {wave.started} · Về {wave.finished} · DNF {wave.dnf} · DQ {wave.dq ?? 0} · Chờ duyệt {wave.dnfPending}</p>)}</article>)}</div></section> : <p role="status">Chưa có số liệu thống kê từ API.</p>}
    <RouteStrip stations={stations} reports={reports} />
    <WaterInventory />
    <CheckpointReview />
    <section className={styles.panel} aria-label="Bỏ cuộc (DNF) chờ xác nhận"><h3>DNF chờ Chủ giải xác nhận</h3>{!canConfirmDnf(session) && <p>Chỉ Chủ giải có quyền xác nhận DNF. Đã nhận hoặc đóng báo cáo không thay đổi kết quả.</p>}{pendingDnf.length ? pendingDnf.map(renderReport) : <p>Không có báo cáo DNF đang chờ.</p>}</section>
    <section className={styles.panel} aria-label="Dòng sự kiện"><h3>Dòng sự kiện mới nhất</h3><div className={styles.filters}><label>Lọc theo trạm<select value={filterStation} onChange={e => setFilterStation(e.target.value)}><option value="">Tất cả trạm</option>{stations.map(row => <option key={row._id} value={row._id}>{row.name} · km {row.km}</option>)}</select></label><label>Lọc mức độ<select value={severity} onChange={e => setSeverity(e.target.value)}><option value="">Tất cả mức độ</option>{Object.entries(severityNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div>{filterOpsReports(reports, filterStation, severity).length ? filterOpsReports(reports, filterStation, severity).map(renderReport) : <p>Chưa có báo cáo phù hợp.</p>}</section>
    {raceOps.canCreateBroadcast && <form className={styles.panel} aria-label="Soạn bảng tin" onSubmit={sendBroadcast}><h3>Gửi bảng tin tới các trạm</h3><label>Đối tượng nhận<select value={audience} onChange={e => setAudience(e.target.value)}><option value="ALL">Tất cả trạm</option>{Object.entries(staffRoleNames).map(([role, label]) => <option key={role} value={role}>{label}</option>)}</select></label><div><label htmlFor={`${fieldId}-0`}>Nội dung bảng tin</label><textarea id={`${fieldId}-0`} required maxLength={2000} value={message} onChange={e => setMessage(e.target.value)} /></div><button disabled={busy || !message.trim()}>Gửi bảng tin</button></form>}
  </div>;
}
