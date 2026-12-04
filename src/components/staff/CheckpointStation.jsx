'use client';
import { useEffect, useRef, useState } from 'react';
import { Route } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { useStation } from './StationShell';
import styles from './CheckpointStation.module.css';

const time = value => new Date(value).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const waveName = wave => wave || 'không chia đợt';

export default function CheckpointStation() {
  const session = useStaff(), station = useStation();
  if (session.staff.accountType !== 'CHECKPOINT' || !session.raceOps?.canCreateCheckpointPass) return <p role="alert">Bạn không có quyền mở màn Kiểm soát của giải này.</p>;
  return <CheckpointContent key={session.staff.id} session={session} station={station} />;
}

function CheckpointContent({ session, station }) {
  const { request } = session, { submit, pending, lastSent, sentRevision, queue, tappedAt } = station;
  const [data, setData] = useState(null), [bib, setBib] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const input = useRef(null), writing = useRef(false);
  useEffect(() => {
    let alive = true, loading = false, nextAt = 0;
    async function load() {
      if (!alive || loading || document.hidden || !navigator.onLine || Date.now() < nextAt) return;
      loading = true;
      try { const result = await request('/checkpoint'); if (alive) { setData(result); setError(''); } }
      catch (e) { if (alive) setError('Chưa làm mới tiến độ: ' + e.message); nextAt = Date.now() + (e.retryAfterMs ?? 10000); }
      finally { loading = false; }
    }
    load(); const timer = setInterval(load, 10000);
    window.addEventListener('online', load); document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('online', load); document.removeEventListener('visibilitychange', load); };
  }, [request, sentRevision]);
  async function record(e) {
    e.preventDefault();
    if (writing.current || !bib.trim() || !data?.station?._id) return;
    // Chụp giờ trước khi ghi localStorage để lần gửi lại giữ đúng lúc người trực bấm Enter.
    const passedAt = tappedAt(), bibNumber = bib.trim().toUpperCase();
    writing.current = true; setBusy(true); setError('');
    try { await submit('/checkpoint/passes', { bibNumber, passedAt, stationId: data.station._id }); setBib(''); input.current?.focus(); }
    catch (e) { setError(e.message); } finally { writing.current = false; setBusy(false); }
  }
  async function suggestDnf(row) {
    if (!window.confirm(`Gửi đề nghị BIB ${row.bibNumber} bỏ cuộc vì quá giờ khống chế? Chủ giải sẽ xem xét và xác nhận; kết quả chưa đổi khi gửi đề nghị.`)) return;
    try { await submit('/reports', { kind: 'DNF_PENDING', bibNumber: row.bibNumber, payload: { reason: `Quá giờ khống chế tại ${data.station.name} · km ${data.station.km}` } }); }
    catch (e) { setError(e.message); }
  }
  const queued = pending.filter(row => row.path === '/checkpoint/passes');
  const receipt = lastSent?.row.path === '/checkpoint/passes' ? lastSent : null;
  const count = data?.categories.reduce((sum, row) => sum + row.passed, 0) ?? 0;
  return <div className={styles.checkpoint}>
    <div className={styles.heading}><Route aria-hidden="true" size={34} /><div><p>KIỂM SOÁT TRÊN ĐƯỜNG CHẠY</p><h2>Không ai bị bỏ lại trên đường</h2></div></div>
    <p>Trạm đã ghi <strong>{count.toLocaleString('vi-VN')}</strong> lượt qua. Mỗi BIB chỉ ghi một lần tại trạm.</p>
    <form className={styles.record} aria-label="Ghi BIB qua trạm" onSubmit={record}>
      <label>BIB qua trạm<input ref={input} className={styles.bib} autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={30} value={bib} onChange={e => setBib(e.target.value)} placeholder="21K-0001" /></label>
      <button disabled={busy || !queue || !bib.trim() || !data?.station?._id}>Ghi qua trạm</button>
      <p>Nhập BIB rồi bấm Enter. Giờ qua trạm được giữ khi mất sóng.</p>
      <p aria-label="Trạng thái lượt qua trạm">{queued.length ? `${queued.some(row => row.state === 'blocked') ? 'Có lượt cần xử lý trong hàng đợi' : 'Đã lưu trên máy, chờ gửi'} · ${queued.length} lượt` : receipt ?
        `${receipt.row.body.bibNumber} · ${receipt.result.duplicate ? 'Đã qua lúc' : 'Đã gửi · Qua lúc'} ${time(receipt.result.pass.passedAt)}${receipt.result.pass.late ? ' · Qua sau giờ khống chế' : ''}` : 'Sẵn sàng ghi BIB qua trạm.'}</p>
    </form>
    {error && <p role="alert">{error}</p>}
    {!!data?.latePasses?.length && <section aria-label="Lượt qua sau giờ khống chế"><h3>Qua sau giờ khống chế</h3><ul>{data.latePasses.map(row => <li key={row._id}>{row.bibNumber || 'Chưa cấp BIB'} · {time(row.passedAt)}</li>)}</ul></section>}
    {!data ? <p>Đang đọc tiến độ trạm…</p> : data.categories.map(category => <section className={styles.category} key={category.categoryId} aria-label={`Tiến độ cự ly ${category.name}`}>
      <h3>{category.name} · {category.distance} km</h3><p><strong>{category.passed} đã qua</strong> / {category.notPassed} chưa qua</p>
      <progress className={styles.progress} aria-label={`Tiến độ ${category.name}`} max={category.passed + category.notPassed || 1} value={category.passed} />
      <p>Giờ khống chế: {category.minutesAfterGun == null ? 'chưa đặt' : `${category.minutesAfterGun} phút sau giờ súng`}. Theo từng đợt xuất phát:</p>
      <div className={styles.waves}>{category.waves.map(wave => <article key={wave.wave} data-overdue={wave.overdue} className={styles.wave}>
        <h4>Đợt {waveName(wave.wave)}</h4><p>{wave.startedAt ? <>Súng: <time dateTime={wave.startedAt}>{time(wave.startedAt)}</time></> : 'Chưa có súng áp dụng cho đợt này.'}</p>
        <p>{wave.cutoffAt ? <>Khống chế: <time dateTime={wave.cutoffAt}>{time(wave.cutoffAt)}</time> · {wave.overdue ? 'Đã quá giờ' : 'Trong giờ'}</> : 'Chưa tính được giờ khống chế.'}</p>
        <p>{wave.passed} đã qua / {wave.notPassed} chưa qua</p>
      </article>)}</div>
      <details open={category.missing.some(row => row.overdue)}><summary>Danh sách chưa qua · {category.notPassed} người</summary>
        {!category.missing.length ? <p>Đã ghi đủ lượt qua trong nhóm theo dõi.</p> : <ul className={styles.missing}>{category.missing.map(row => <li key={row.registrationId} data-overdue={row.overdue}>
          <strong>{row.bibNumber || 'Chưa cấp BIB'}</strong><span>Đợt {waveName(row.wave)} · {row.overdue ? 'Quá giờ khống chế' : 'Chưa qua trạm'}</span>
          {row.resultStatus === 'FINISHED' && <span>Đã về đích · cần đối chiếu lượt qua, không đề nghị DNF.</span>}
          {row.canSuggestDnf && row.bibNumber && <button disabled={pending.some(item => item.path === '/reports' && item.body.kind === 'DNF_PENDING' && item.body.bibNumber === row.bibNumber)} onClick={() => suggestDnf(row)}>Đề nghị bỏ cuộc (DNF) cho BIB {row.bibNumber}</button>}
        </li>)}</ul>}
      </details>
    </section>)}
    <p>Tiến độ theo vé đã điểm danh của cự ly đi qua km trạm, loại DNF (bỏ cuộc), DNS (không xuất phát) và DQ (truất quyền). Đề nghị bỏ cuộc chờ Chủ giải xác nhận.</p>
  </div>;
}
