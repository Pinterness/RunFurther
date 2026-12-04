'use client';
import { useId, useRef, useState } from 'react';
import { HandHelping } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { useStation } from './StationShell';
import styles from './SupportStation.module.css';

export default function SupportStation() {
  const fieldId = useId();
  const { staff, raceOps } = useStaff(), { submit } = useStation();
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const inFlight = useRef(false);
  if (staff.accountType !== 'VOLUNTEER' || !raceOps?.canCreateReport) return <p role="alert">Bạn không có quyền mở màn Hỗ trợ chung của giải này.</p>;
  async function send(e) {
    e.preventDefault(); if (inFlight.current || !reason.trim()) return;
    inFlight.current = true; setBusy(true); setError('');
    try { await submit('/reports', { kind: 'INCIDENT', severity: 'MEDIUM', payload: { reason: reason.trim() } }); setReason(''); }
    catch (e) { setError(e.message); } finally { inFlight.current = false; setBusy(false); }
  }
  const tasks = staff.assignment?.tasks || [];
  return <div className={styles.support}><section className={styles.tasks} aria-label="Việc được giao"><div className={styles.heading}><HandHelping aria-hidden="true" size={32} /><h2>Cùng giữ ngày đua trọn vẹn</h2></div><h3>Việc được giao</h3>
    {tasks.length ? <ol>{tasks.map((task, i) => <li key={i}><span>{String(i + 1).padStart(2, '0')}</span><p>{task}</p></li>)}</ol> : <p>Chưa có việc cụ thể. Liên hệ Chủ giải hoặc Quản lý nhân sự để nhận hướng dẫn.</p>}
    <p>Danh sách hướng dẫn từ ban tổ chức. Phiên trực làm mới mỗi 60 giây; đưa tab ra trước để kiểm tra việc mới.</p>
  </section><form className={styles.incident} aria-label="Báo sự cố chung" onSubmit={send}><h3>Có việc cần điều hành hỗ trợ?</h3><div><label htmlFor={`${fieldId}-0`}>Nội dung sự cố</label><textarea id={`${fieldId}-0`} required maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} /></div><button disabled={busy || !reason.trim()}>Gửi sự cố chung</button>{error && <p role="alert">{error}</p>}</form></div>;
}
