'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { MapPinCheck } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { useStation } from './StationShell';
import styles from './CheckpointStation.module.css';

function CutoffForm({ station, request, onSaved }) {
  const [values, setValues] = useState(() => Object.fromEntries(station.checkpointCutoffs.map(row => [row.categoryId, String(row.minutesAfterGun)])));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const cutoffs = station.categories.filter(row => values[row.categoryId]?.trim()).map(row => ({ categoryId: row.categoryId, minutesAfterGun: Number(values[row.categoryId]) }));
      await request('/stations/' + station.stationId + '/cutoffs', { method: 'PUT', body: JSON.stringify({ cutoffs }) });
      setNotice('Đã lưu giờ khống chế chung của trạm.'); onSaved();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <form className={styles.cutoffs} aria-label={`Giờ khống chế ${station.name}`} onSubmit={save}>
    <h5>Giờ khống chế theo cự ly</h5><p>Phút sau giờ súng của từng đợt. Để trống để bỏ mốc khống chế.</p>
    <div className={styles.cutoffGrid}>{station.categories.map(category => <label key={category.categoryId}>{category.name} · phút sau giờ súng<input type="number" min="0" step="any" value={values[category.categoryId] ?? ''} onChange={e => setValues(current => ({ ...current, [category.categoryId]: e.target.value }))} /></label>)}</div>
    <button disabled={busy}>Lưu giờ khống chế</button><p role="status" aria-live="polite">{notice}</p>{error && <p role="alert">{error}</p>}
  </form>;
}

function DqForm({ row, pending, submit }) {
  const fieldId = useId();
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const writing = useRef(false), path = '/checkpoint/' + row.registrationId + '/dq';
  async function confirm(e) {
    e.preventDefault();
    if (writing.current || !reason.trim() || !window.confirm(`Xác nhận truất quyền (DQ) BIB ${row.bibNumber || 'chưa cấp'} sau khi đã xem xét? Người chạy sẽ không được xếp hạng hoặc cấp chứng nhận.`)) return;
    writing.current = true; setBusy(true); setError('');
    try { await submit(path, { expectedRevision: row.expectedRevision, reason: reason.trim() }); }
    catch (e) { setError(e.message); } finally { writing.current = false; setBusy(false); }
  }
  const queued = pending.some(item => item.path === path);
  return <form aria-label={`Xác nhận DQ ${row.bibNumber}`} onSubmit={confirm}>
    <div><label htmlFor={`${fieldId}-0`}>Lý do truất quyền</label><textarea id={`${fieldId}-0`} required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></div>
    <button disabled={busy || queued || !reason.trim()}>Xác nhận DQ</button>
    {queued && <p role="status">Đã lưu trên máy, chờ gửi. Chỉ đổi kết quả sau khi server xác nhận.</p>}{error && <p role="alert">{error}</p>}
  </form>;
}

export default function CheckpointReview() {
  const { request, staff, raceOps } = useStaff(), { submit, pending, sentRevision } = useStation();
  const [data, setData] = useState(null), [error, setError] = useState(''), [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!raceOps.canReviewCheckpoints) return;
    let alive = true, loading = false, nextAt = 0;
    async function load() {
      if (!alive || loading || document.hidden || !navigator.onLine || Date.now() < nextAt) return;
      loading = true;
      try { const result = await request('/checkpoint/review'); if (alive) { setData(result); setError(''); } }
      catch (e) { if (alive) setError('Chưa làm mới đối chiếu: ' + e.message); nextAt = Date.now() + (e.retryAfterMs ?? 10000); }
      finally { loading = false; }
    }
    load(); const timer = setInterval(load, 10000); document.addEventListener('visibilitychange', load); window.addEventListener('online', load);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', load); window.removeEventListener('online', load); };
  }, [request, raceOps.canReviewCheckpoints, sentRevision, revision]);
  if (!raceOps.canReviewCheckpoints) return null;
  return <section className={styles.review} aria-label="Đối chiếu trạm kiểm soát">
    <h3><MapPinCheck aria-hidden="true" />Đối chiếu trạm kiểm soát</h3><p>Cờ nghi đi tắt chỉ để xem xét. Tỉ lệ chỉ tính lượt qua của người đã về đích trong cự ly đi qua trạm; dưới 80% thì tắt cờ.</p>
    {error && <p role="alert">{error}</p>}
    {!data ? <p role="status">Đang đối chiếu lượt qua…</p> : <>
      {!data.stations.length && <p>Chưa có trạm kiểm soát.</p>}
      {!!data.latePasses?.length && <section aria-label="Đối chiếu lượt qua sau giờ khống chế"><h4>Qua sau giờ khống chế</h4><ul>{data.latePasses.map(row => <li key={row._id}>{row.bibNumber || 'Chưa cấp BIB'} · {row.stationName} · {new Date(row.passedAt).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</li>)}</ul></section>}
      {data.stations.map(station => <article key={station.stationId}>
        <h4>{station.name} · km {station.km}</h4><p className={styles.ratio}>{station.recordingRate == null ? 'Chưa có người về đích · chưa tính tỉ lệ' : `${station.recordedFinished} / ${station.finished} người đã về đích · ${(station.recordingRate * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`}</p>
        <p>{station.flagEnabled ? 'Đã bật cờ thiếu trạm để xem xét.' : station.recordingRate == null ? 'Chưa bật cờ thiếu trạm.' : 'Tỉ lệ dưới 80% · đã tắt cờ thiếu trạm.'}</p>
        {raceOps.canConfigureCheckpoints && <CutoffForm key={station.stationId + JSON.stringify(station.checkpointCutoffs)} station={station} request={request} onSaved={() => setRevision(value => value + 1)} />}
      </article>)}
      <h4>Nghi đi tắt · cần xem xét</h4><p>Chỉ Chủ giải xác nhận truất quyền (DQ) sau khi xem xét bằng chứng. DQ không chiếm hạng và không phải bỏ cuộc (DNF).</p>
      {!data.suspicions.length ? <p>Chưa có cờ nghi đi tắt đủ độ tin cậy.</p> : data.suspicions.map(row => <article className={styles.candidate} key={row.registrationId}>
        <h4>{row.bibNumber || 'Chưa cấp BIB'} · {row.fullName}</h4><p>{row.categoryName} · Đợt {row.wave || 'không chia đợt'}</p>
        <ul>{row.missingStations.map(station => <li key={station.stationId}>Thiếu {station.name} · km {station.km}</li>)}</ul>
        {staff.accountType === 'EVENT_ADMIN' && raceOps.canConfirmDq && <DqForm key={row.registrationId + ':' + row.expectedRevision} row={row} pending={pending} submit={submit} />}
      </article>)}
    </>}
  </section>;
}
