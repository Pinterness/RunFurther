'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Timer, Flag } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { useStation } from './StationShell';
import { readStaffFeed } from '../../lib/staffFeed.mjs';
import { timingRows, waitingFinishes, assignBibCommand, canUndoFinish, timingGun, elapsedTime, bibAssignmentTarget, mergeTimingRows, utcToVietnamTime, vietnamTimeToUtc } from '../../lib/staffTiming.mjs';
import styles from './TimingStation.module.css';

const actionNames = { FINISH: 'Ghi về đích', ASSIGN_BIB: 'Gán BIB', OVERWRITE: 'Ghi đè', SUPERSEDE: 'Được thay thế', UNASSIGN: 'Gỡ BIB', unassign: 'Gỡ BIB', UNDO: 'Hoàn tác', RESTORE: 'Khôi phục' };
const time = value => new Date(value).toLocaleTimeString('vi-VN');

export default function TimingStation() {
  const session = useStaff(), station = useStation();
  if (!['TIMING', 'EVENT_ADMIN'].includes(session.staff.accountType) || !session.raceOps?.canEditFinish) return <p role="alert">Bạn không có quyền mở màn Tính giờ của giải này.</p>;
  return <TimingContent key={session.staff.id} session={session} station={station} />;
}

function TimingContent({ session, station }) {
  const fieldId = useId();
  const { request, raceOps } = session, { submit, pending, lastSent, sentRevision, queue } = station;
  const [logs, setLogs] = useState([]), [guns, setGuns] = useState([]), [stats, setStats] = useState(null);
  const [categoryId, setCategoryId] = useState(''), [wave, setWave] = useState(''), [mode, setMode] = useState('single');
  const [bib, setBib] = useState(''), [selectedId, setSelectedId] = useState(''), [error, setError] = useState('');
  const [bibTarget, setBibTarget] = useState(null);
  const [busy, setBusy] = useState(false), [now, setNow] = useState(null), [correction, setCorrection] = useState(null);
  const [unassigning, setUnassigning] = useState(null);
  const [reason, setReason] = useState(''), [correctedAt, setCorrectedAt] = useState('');
  const since = useRef(null), rows = useRef([]), refresh = useRef(null), writing = useRef(false), bibInput = useRef(null);
  useEffect(() => {
    const tick = () => setNow(Date.now() + (session.responseMeta.current?.clockOffsetMs || 0));
    tick(); const timer = setInterval(tick, 1000); return () => clearInterval(timer);
  }, [session.responseMeta]);
  useEffect(() => {
    let alive = true, loading = false, nextAt = 0, summaryAt = 0;
    async function load() {
      if (!alive || loading || document.hidden || !navigator.onLine || Date.now() < nextAt) return;
      loading = true;
      try {
        const feed = await readStaffFeed(request, '/finish', 'finishLogs', since.current);
        if (!alive) return;
        rows.current = mergeTimingRows(rows.current, feed.rows); since.current = feed.since; setLogs(rows.current);
        // Giới hạn thăm dò để dành lượt API cho người trực bấm về đích.
        if (Date.now() >= summaryAt) {
          const starts = await request('/start');
          if (!alive) return;
          setGuns(current => mergeTimingRows(current, starts.startGuns));
          const result = await request('/race-ops/stats');
          if (!alive) return;
          setStats(result); setCategoryId(value => value || result.categories[0]?.categoryId || '');
          summaryAt = Date.now() + 30000;
        }
        setError('');
        nextAt = Date.now() + 3000;
      } catch (e) { if (alive) setError('Chưa làm mới dữ liệu: ' + e.message); nextAt = Date.now() + (e.retryAfterMs ?? 15000); }
      finally { loading = false; }
    }
    refresh.current = load;
    load(); const timer = setInterval(load, 15000);
    document.addEventListener('visibilitychange', load); window.addEventListener('online', load);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', load); window.removeEventListener('online', load); };
  }, [request]);
  useEffect(() => {
    if (lastSent?.result.finishLog) {
      rows.current = mergeTimingRows(rows.current, [lastSent.result.finishLog]); setLogs(rows.current);
    }
    if (lastSent?.result.startGun) setGuns(current => mergeTimingRows(current, [lastSent.result.startGun]));
  }, [lastSent]);
  useEffect(() => { if (sentRevision) refresh.current?.(); }, [sentRevision]);
  const category = stats?.categories.find(row => row.categoryId === categoryId);
  const waiting = waitingFinishes(logs, categoryId, wave).filter(row => !pending.some(item => item.path.startsWith(`/finish/${row._id}/`)));
  const selected = bibAssignmentTarget(waiting, selectedId, bibTarget);
  const gun = timingGun(guns, categoryId, wave), exactGun = guns.find(row => row.categoryId === categoryId && row.wave === wave);
  const creating = raceOps.canStart === true;
  const hasCommand = path => pending.some(row => row.path === path);
  const startPending = pending.some(row => row.path === '/start' && row.body.categoryId === categoryId && row.body.wave === wave);
  const startLocked = (wave === '' ? gun?.locked : exactGun?.locked) || logs.some(row => row.categoryId === categoryId && row.wave === wave);
  const timingPending = pending.filter(row => row.path.startsWith('/finish'));
  async function perform(work) {
    if (writing.current) return;
    writing.current = true; setBusy(true); setError('');
    try { await work(); }
    catch (e) { setError(e.message); }
    finally { writing.current = false; setBusy(false); }
  }
  function start() {
    // Chụp giờ trước hộp xác nhận để không cộng thời gian đọc hộp thoại vào giờ súng.
    const startedAt = station.tappedAt();
    if (exactGun && !window.confirm(`Bấm lại súng ${category?.name}, đợt ${wave || 'cả cự ly'}? Giờ cũ ${time(exactGun.startedAt)} vẫn nằm trong lịch sử.`)) return;
    perform(() => submit('/start', { categoryId, wave: wave.trim(), startedAt, confirm: Boolean(exactGun) }));
  }
  function finish(unknown = false) {
    const tappedAt = station.tappedAt();
    perform(async () => {
      await submit('/finish', unknown ? { bibNumber: null, categoryId, wave: wave.trim(), tappedAt } : { bibNumber: bib.trim().toUpperCase(), tappedAt });
      if (!unknown) { setBib(''); bibInput.current?.focus(); }
    });
  }
  function saveBib(e) {
    e.preventDefault();
    if (mode !== 'bib') return finish();
    if (!selected) { setError('Chưa có số thứ tự chờ. Chọn đúng cự ly/đợt hoặc chờ máy bấm giờ gửi lên.'); return; }
    const command = assignBibCommand(selected, bib);
    perform(async () => { await submit(command.path, command.body); setBib(''); setSelectedId(''); setBibTarget(null); bibInput.current?.focus(); });
  }
  function openCorrection(row, conflict = null) {
    setCorrection({ row, conflict }); setCorrectedAt(utcToVietnamTime(row.tappedAt)); setReason('');
  }
  function changeScope(nextCategory, nextWave) {
    setCategoryId(nextCategory); setWave(nextWave); setSelectedId(''); setBibTarget(null); setBib('');
  }
  function changeBib(value) {
    // Ghim cả revision ngay lúc gõ để lần thăm dò không đưa BIB sang số kế tiếp.
    if (mode === 'bib') setBibTarget(current => value ? current || selected || { _id: '', revision: 0 } : null);
    setBib(value);
  }
  function chooseFinish(row) {
    setCategoryId(row.categoryId); setWave(row.wave); setMode('bib'); setSelectedId(row._id); setBibTarget(row); setBib('');
    setTimeout(() => { bibInput.current?.focus(); bibInput.current?.scrollIntoView({ block: 'center' }); }, 0);
  }
  function overwrite(e) {
    e.preventDefault();
    const tappedAt = vietnamTimeToUtc(correctedAt);
    if (!tappedAt) { setError('Giờ Việt Nam không hợp lệ. Vui lòng nhập đủ giây.'); return; }
    if (!window.confirm(`Ghi đè giờ của BIB ${correction.row.bibNumber}? Kết quả cũ được giữ trong lịch sử.`)) return;
    perform(async () => {
      await submit('/finish', { bibNumber: correction.row.bibNumber, tappedAt, overwrite: true,
        expectedFinishLogId: correction.conflict ? correction.conflict.error.details.finishLogId : correction.row._id, reason: reason.trim() });
      if (correction.conflict) await queue.discard(correction.conflict.clientId);
      setCorrection(null);
    });
  }
  const shiftCount = logs.filter(row => row.accountId === session.staff.id).length;
  return <div className={styles.station}>
    <section className={styles.board} aria-label="Đồng hồ vạch đích"><p><Timer aria-hidden="true" /> VẠCH ĐÍCH · G</p><h2>Tính giờ</h2><p>{category?.name || 'Chọn cự ly'} · {wave ? `Đợt ${wave}` : 'Cả cự ly'}</p><div className={styles.clock} aria-label="Thời gian từ súng">{elapsedTime(gun, now ?? Date.now())}</div><p>{gun ? `Giờ súng ${time(gun.startedAt)} · Phiên bản ${gun.revision}` : 'Chưa có súng áp dụng cho cự ly/đợt này'}</p><p>Bạn đã ghi {shiftCount} lượt về đích.</p></section>
    {error && <p role="alert">{error}</p>}
    <section className={styles.panel} aria-label="Xuất phát theo cự ly và đợt"><h3><Flag aria-hidden="true" /> Súng xuất phát</h3><div className={styles.grid}><label>Cự ly<select value={categoryId} onChange={e => changeScope(e.target.value, wave)}><option value="">Chọn cự ly</option>{stats?.categories.map(row => <option key={row.categoryId} value={row.categoryId}>{row.name}</option>)}</select></label><label>Đợt xuất phát (để trống: cả cự ly)<input maxLength={30} list="timing-waves" value={wave} onChange={e => changeScope(categoryId, e.target.value.trim())} /><datalist id="timing-waves">{category?.waves.filter(row => row.wave).map(row => <option key={row.wave} value={row.wave} />)}</datalist></label></div><button disabled={busy || !creating || !categoryId || startLocked || startPending} onClick={start}>{exactGun ? 'Bấm lại súng' : 'Xuất phát'}</button>{startLocked && <p>Đã có lần về đích trong phạm vi này. Súng bị khóa, kể cả lần đã hoàn tác.</p>}{!creating && <p>Giải đã kết thúc. Chỉ được sửa kết quả trong thời hạn 72 giờ.</p>}<details><summary>Lịch sử súng xuất phát</summary>{guns.filter(row => row.categoryId === categoryId).map(row => <article key={row._id}><h4>Đợt {row.wave || 'cả cự ly'}{row.locked && ' · Đã khóa'}</h4>{row.history.map(item => <p key={item.revision}>Lần {item.revision} · {time(item.startedAt)} · Người bấm {item.accountId}</p>)}</article>)}</details></section>
    {stats && <section className={styles.panel} aria-label="Số người về và xuất phát"><h3>Về đích / Xuất phát · ước tính</h3><div className={styles.grid}>{stats.categories.map(row => <article key={row.categoryId}><h4>{row.name}</h4><strong className={styles.metric}>{row.finished} / {row.started}</strong>{row.waves.map(w => <p key={w.wave}>Đợt {w.wave || 'không chia đợt'}: {w.finished} / {w.started}</p>)}</article>)}</div><p>Xuất phát tính từ người đã điểm danh có súng áp dụng, loại DNS. Lần chưa rõ BIB chưa cộng vào số người về.</p></section>}
    <section className={styles.panel} aria-label="Ghi về đích"><h3>Ghi về đích</h3><label>Chế độ vạch đích<select value={mode} onChange={e => { setMode(e.target.value); setBib(''); setBibTarget(null); setSelectedId(''); }}><option value="single">Một người · nhập BIB và ghi giờ</option><option value="tap">Hai người · máy bấm giờ</option><option value="bib">Hai người · máy nhập BIB</option></select></label>
      {mode === 'bib' && <><p role="status">{waiting.length ? `${waiting.length} số thứ tự chờ BIB. Đối chiếu thứ tự trước khi ghép.` : 'Chưa có số thứ tự chờ. Nếu đã đọc BIB, hai máy đang lệch số lượng; chờ đồng bộ hoặc kiểm tra cự ly/đợt.'}</p>{bibTarget && !selected && <p role="alert">Số thứ tự đang nhập đã thay đổi hoặc không còn chờ. Giữ BIB trên màn; chọn lại đúng số trước khi gán.</p>}<label>Số thứ tự cần gán<select value={selected?._id || ''} onChange={e => { setSelectedId(e.target.value); setBibTarget(waiting.find(row => row._id === e.target.value) || { _id: '', revision: 0 }); }}><option value="">Chọn số thứ tự</option>{waiting.map(row => <option key={row._id} value={row._id}>#{row.seq} · {time(row.tappedAt)} · {row.gunTime}</option>)}</select></label><p>Có thể chọn số khác để sửa ghép lệch. Hệ thống không tự lấy giờ mới khi gán BIB.</p></>}
      {mode !== 'tap' && <form onSubmit={saveBib}><label>BIB về đích<input ref={bibInput} className={styles.bib} required maxLength={30} inputMode="numeric" autoComplete="off" value={bib} onChange={e => changeBib(e.target.value)} /></label><button disabled={busy || !bib.trim() || (mode === 'bib' ? !selected || hasCommand(`/finish/${selected._id}/assign-bib`) : !creating)}>{mode === 'bib' ? `Gán BIB cho #${selected?.seq ?? '—'}` : 'Ghi về đích'}</button></form>}
      {mode !== 'bib' && <button className={styles.tap} disabled={busy || !creating || !categoryId || !gun} onClick={() => finish(true)}>{mode === 'tap' ? 'Về · ghi giờ chưa rõ BIB' : 'Về đích chưa rõ BIB'}</button>}
      <p role="status" aria-live="polite">{waiting.length} lượt chờ BIB trong cự ly/đợt này · {timingPending.length} lệnh tính giờ đã lưu trên máy, chờ gửi. Số thứ tự toàn giải chỉ có sau khi server nhận.</p>
    </section>
    {pending.filter(row => row.path === '/finish' && row.error?.code === 'FINISH_EXISTS' && row.error.details && 'finishLogId' in row.error.details).map(row => <section className={styles.panel} key={row.clientId} aria-label="Đối chiếu BIB đã có kết quả"><h3>BIB {row.body.bibNumber} đã có kết quả</h3><p>Kết quả hiện có: {row.error.details.finishResult?.gunTime || row.error.details.finishResult?.chipTime || row.error.details.finishResult?.status}. Giờ vừa bấm: {time(row.body.tappedAt)}.</p><button disabled={busy} onClick={() => openCorrection(row.body, row)}>Đối chiếu và ghi đè</button></section>)}
    {unassigning && <form className={styles.panel} aria-label="Gỡ BIB" onSubmit={e => { e.preventDefault(); perform(async () => { await submit(`/finish/${unassigning._id}/unassign-bib`, { expectedRevision: unassigning.revision, reason: reason.trim() }); setUnassigning(null); }); }}><h3>Gỡ BIB {unassigning.bibNumber} khỏi #{unassigning.seq}</h3><div><label htmlFor={`${fieldId}-0`}>Lý do gỡ BIB</label><textarea id={`${fieldId}-0`} required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></div><div className={styles.actions}><button disabled={busy || !reason.trim()}>Xác nhận gỡ BIB</button><button type="button" onClick={() => setUnassigning(null)}>Hủy gỡ BIB</button></div></form>}
    {correction && <form className={styles.panel} aria-label="Sửa giờ về đích" onSubmit={overwrite}><h3>Ghi đè BIB {correction.row.bibNumber}</h3><label>Giờ về đích (giờ Việt Nam)<input type="datetime-local" step="0.001" required value={correctedAt} onChange={e => setCorrectedAt(e.target.value.length === 16 ? `${e.target.value}:00` : e.target.value)} /></label><div><label htmlFor={`${fieldId}-1`}>Lý do sửa giờ</label><textarea id={`${fieldId}-1`} required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></div><div className={styles.actions}><button disabled={busy || !reason.trim() || !vietnamTimeToUtc(correctedAt)}>Xác nhận ghi đè</button><button type="button" onClick={() => setCorrection(null)}>Hủy sửa giờ</button></div></form>}
    <section className={styles.panel} aria-label="20 lượt về đích gần nhất"><h3>20 lượt về đích gần nhất</h3><p>Dữ liệu thăm dò mỗi 15 giây, thống kê và súng mỗi 30 giây. Mất mạng vẫn giữ giờ lúc bấm.</p>{timingRows(logs).map(row => <article key={row._id} className={styles.log} data-finish-seq={row.seq}><h4>#{row.seq} · {row.bibNumber || 'Chưa rõ BIB'}</h4><strong className={styles.result}>{row.gunTime} · Giờ súng</strong><p>{stats?.categories.find(c => c.categoryId === row.categoryId)?.name} · Đợt {row.wave || 'cả cự ly'} · Bấm {time(row.tappedAt)} · Server nhận {time(row.receivedAt)}</p>{row.cutOffExceeded && <p>Quá giờ khống chế · Chờ Chủ giải xét, kết quả vẫn được lưu.</p>}{row.undoneAt ? <p>Đã hoàn tác</p> : row.supersededBy ? <p>Đã được thay thế bởi lần sửa khác</p> : <div className={styles.actions}><button aria-describedby={!canUndoFinish(row, now ?? 0) ? `undo-expired-${row._id}` : undefined} disabled={busy || !canUndoFinish(row, now ?? 0) || pending.some(item => item.path.startsWith(`/finish/${row._id}/`))} onClick={() => perform(() => submit(`/finish/${row._id}/undo`, { expectedRevision: row.revision }))}>Hoàn tác #{row.seq}</button>{!canUndoFinish(row, now ?? 0) && <p id={`undo-expired-${row._id}`}>Đã quá 60 giây nên không hoàn tác được. Dùng Sửa giờ hoặc Gỡ BIB.</p>}{!row.bibNumber ? <button disabled={hasCommand(`/finish/${row._id}/assign-bib`)} onClick={() => chooseFinish(row)}>Gán BIB #{row.seq}</button> : <><button disabled={busy || hasCommand('/finish')} onClick={() => { setUnassigning(null); openCorrection(row); }}>Sửa giờ #{row.seq}</button><button disabled={busy || pending.some(item => item.path.startsWith(`/finish/${row._id}/`))} onClick={() => { setCorrection(null); setUnassigning(row); setReason(''); }}>Gỡ BIB #{row.seq}</button></>}</div>}<details><summary>Lịch sử #{row.seq} · Phiên bản {row.revision}</summary>{row.history?.map((item, i) => <div key={i}><p>{actionNames[item.action] || item.action} · {time(item.at)} · Người sửa {item.accountId}{item.reason && ` · ${item.reason}`}</p><pre>Trước: {JSON.stringify(item.before)}{'\n'}Sau: {JSON.stringify(item.after)}</pre></div>)}</details></article>)}{!logs.length && <p>Chưa có lần về đích được server ghi nhận.</p>}</section>
  </div>;
}
