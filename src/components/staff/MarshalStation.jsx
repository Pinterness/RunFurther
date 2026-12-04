'use client';
import { useId, useRef, useState } from 'react';
import { HeartPulse, TriangleAlert, Route, Users, Megaphone } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { useStation } from './StationShell';
import { INCIDENTS, marshalReport } from '../../lib/staffMarshal.cjs';
import styles from './MarshalStation.module.css';

const icons = { MEDICAL: HeartPulse, OBSTACLE: TriangleAlert, DIRECTION: Route, CROWD: Users, OTHER: Megaphone };
export default function MarshalStation() {
  const fieldId = useId();
  const { staff, raceOps } = useStaff(), { submit, lastSent } = useStation();
  const [location, setLocation] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const inFlight = useRef(false);
  if (staff.accountType !== 'MARSHAL' || !raceOps?.canCreateReport) return <p role="alert">Bạn không có quyền mở màn Điều phối của giải này.</p>;
  async function send(type) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try { await submit('/reports', marshalReport(type, location, note)); setNote(''); }
    catch (e) { setError(e.message); } finally { inFlight.current = false; setBusy(false); }
  }
  return <section className={styles.marshal} aria-label="Báo sự cố đường chạy">
    <p className={styles.eyebrow}>QUAN SÁT · BÁO NHANH · GIỮ ĐƯỜNG THÔNG</p><h2>Bạn là đôi mắt của đường chạy</h2>
    <p>Chọn sự cố để gửi ngay. “Người chạy ngã hoặc cần y tế” báo tới mọi máy Y tế và Phòng điều hành.</p>
    <div className={styles.fields}><label>Vị trí ngắn (tùy chọn)<input maxLength={150} value={location} onChange={e => setLocation(e.target.value)} placeholder="Ví dụ: km 7, cổng phía đông" /></label><div><label htmlFor={`${fieldId}-0`}>Ghi chú quan sát (tùy chọn)</label><textarea id={`${fieldId}-0`} maxLength={1500} value={note} onChange={e => setNote(e.target.value)} placeholder="Ghi vị trí và tình trạng nhìn thấy. Không ghi bệnh sử." /></div></div>
    <p>Ghi vị trí và tình trạng nhìn thấy. Không ghi bệnh sử.</p>
    <div className={styles.buttons}>{Object.entries(INCIDENTS).map(([type, label]) => { const Icon = icons[type]; return <button key={type} disabled={busy} onClick={() => send(type)}><Icon aria-hidden="true" size={28} /><span>{label}</span></button>; })}</div>
    {lastSent?.row.path === '/reports' && lastSent.result.report?.payload.incidentType && <aside aria-label="Báo cáo vừa gửi"><p>{INCIDENTS[lastSent.result.report.payload.incidentType]} · {lastSent.result.report.payload.location || 'Vị trí trạm theo phân công'} · <time dateTime={lastSent.result.report.occurredAt}>{new Date(lastSent.result.report.occurredAt).toLocaleTimeString('vi-VN')}</time></p></aside>}
    {error && <p role="alert">{error}</p>}<p>Vị trí trạm trong phân công luôn được gửi kèm. Nếu mất sóng, báo cáo lưu trên máy và tự gửi lại khi có mạng.</p>
  </section>;
}
