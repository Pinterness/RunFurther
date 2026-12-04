'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Ambulance, HeartPulse, ShieldCheck, Stethoscope } from 'lucide-react';
import { useStaff } from './StaffPortal';
import { useStation } from './StationShell';
import HealthAlerts from './HealthAlerts';
import { TRIAGE, PROBLEMS, OUTCOMES, ambulanceTap } from '../../lib/staffMedical.cjs';
import styles from './MedicalStation.module.css';

const empty = () => ({ bibNumber: '', unknownDescription: '', triage: 'GREEN', problem: '', issue: '', treatment: '', alertClientId: null });
function EmergencyContact({ runner }) {
  return <aside className={styles.contact} aria-label="Liên hệ khẩn cấp từ vé"><h4>Liên hệ khẩn cấp từ vé</h4>
    <p>{runner.emergencyContact || 'Vé chưa có tên người liên hệ.'}</p>
    {runner.emergencyPhone ? <a href={'tel:' + runner.emergencyPhone.replace(/[^+\d]/g, '')}>{runner.emergencyPhone}</a> : <p>Vé chưa có số điện thoại khẩn cấp.</p>}
  </aside>;
}
export default function MedicalStation() {
  const fieldId = useId();
  const { staff, raceOps, request } = useStaff(), { submit, sentRevision, pending, lastSent } = useStation();
  const owner = staff.accountType === 'EVENT_ADMIN';
  const allowed = ['MEDICAL', 'EVENT_ADMIN'].includes(staff.accountType) && raceOps?.canReadMedical === true;
  const canOpen = allowed && raceOps.canCreateMedical, canClose = allowed && raceOps.canCloseMedical;
  const [form, setForm] = useState(empty), [runner, setRunner] = useState(null), [cases, setCases] = useState([]);
  const [selected, setSelected] = useState(null), [closing, setClosing] = useState({ outcome: 'CONTINUE', treatment: '', hospitalName: '' });
  const [listStatus, setListStatus] = useState('OPEN'), [nextId, setNextId] = useState(null), [stats, setStats] = useState([]);
  const [retention, setRetention] = useState(null), [days, setDays] = useState(90), [audit, setAudit] = useState(null);
  const [stations, setStations] = useState([]), [stationId, setStationId] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [refresh, setRefresh] = useState(0);
  const [armedUntil, setArmedUntil] = useState(0), [calling, setCalling] = useState(false);
  const active = useRef(true), generation = useRef(0);
  const medicalRoot = useRef(null), emergencyBar = useRef(null);
  const caseOpener = useRef(null), detailHeading = useRef(null), listHeading = useRef(null);
  function returnCaseFocus() {
    requestAnimationFrame(() => {
      if (caseOpener.current?.isConnected) caseOpener.current.focus();
      else listHeading.current?.focus();
    });
  }
  useEffect(() => {
    if (!selected && caseOpener.current && !caseOpener.current.isConnected && document.activeElement === document.body) returnCaseFocus();
  }, [cases, selected]);
  function syncEmergencySpace() {
    if (!medicalRoot.current || !emergencyBar.current) return;
    const bar = emergencyBar.current.getBoundingClientRect(), space = Math.ceil(bar.height) + 16 + 'px';
    medicalRoot.current.style.setProperty('--medical-footer-space', space);
    document.documentElement.style.scrollPaddingBottom = space;
    const focused = document.activeElement;
    if (medicalRoot.current.contains(focused) && !emergencyBar.current.contains(focused) && focused.getBoundingClientRect().bottom > bar.top - 16) focused.scrollIntoView({ block: 'nearest' });
  }
  useEffect(() => {
    if (!allowed || !emergencyBar.current) return;
    const previous = document.documentElement.style.scrollPaddingBottom;
    const observer = new ResizeObserver(syncEmergencySpace);
    syncEmergencySpace(); observer.observe(emergencyBar.current);
    return () => { observer.disconnect(); document.documentElement.style.scrollPaddingBottom = previous; };
  }, [allowed]);
  useEffect(() => { active.current = true; return () => { active.current = false; generation.current++; }; }, []);
  useEffect(() => {
    if (lastSent?.row.path.startsWith('/medical/')) setNotice('Đã gửi lệnh y tế. Nội dung lệnh đã được xóa khỏi hàng đợi trên máy.');
  }, [lastSent]);
  useEffect(() => {
    if (!allowed) { setCases([]); setSelected(null); setRunner(null); setAudit(null); setForm(empty()); setClosing({ outcome: 'CONTINUE', treatment: '', hospitalName: '' }); return; }
    let alive = true, loading = false, nextAt = 0;
    async function load() {
      if (loading || document.hidden || !navigator.onLine || Date.now() < nextAt) return;
      loading = true;
      try {
        const [list, policy, totals] = await Promise.all([request('/medical/cases?status=' + listStatus), request('/medical/retention'), request('/medical/stats')]);
        if (alive) { setCases(list.cases); setNextId(list.nextId); setRetention(policy); setStats(totals.stats); setError(''); }
      } catch (e) { if (alive) setError(e.message); nextAt = Date.now() + (e.retryAfterMs ?? 30000); }
      finally { loading = false; }
    }
    load(); const timer = setInterval(load, 30000); window.addEventListener('online', load); document.addEventListener('visibilitychange', load);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('online', load); document.removeEventListener('visibilitychange', load); };
  }, [allowed, request, sentRevision, refresh, listStatus]);
  useEffect(() => {
    if (!owner || !allowed) return;
    const controller = new AbortController();
    request('/stations', { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setStations(result.stations.filter(row => row.kind === 'MEDICAL')); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [allowed, owner, request]);
  useEffect(() => { if (retention) setDays(retention.days); }, [retention?.days]);
  useEffect(() => {
    if (!armedUntil) return;
    const timer = setTimeout(() => setArmedUntil(0), Math.max(0, armedUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [armedUntil]);
  const location = owner ? { stationId } : {};
  async function findRunner() {
    const revision = ++generation.current;
    setBusy(true); setError(''); setRunner(null);
    try {
      const result = await request('/medical/runner?bibNumber=' + encodeURIComponent(form.bibNumber.trim()));
      if (active.current && generation.current === revision) setRunner(result.runner);
    } catch (e) { if (active.current && generation.current === revision) setError(e.message); }
    finally { if (active.current) setBusy(false); }
  }
  async function chooseProblem(problem) {
    setForm(current => ({ ...current, problem }));
    if (problem !== 'CARDIAC_ARREST' || form.alertClientId) return;
    if (owner && !stationId) { setError('Chọn trạm y tế trước khi gọi hỗ trợ.'); return; }
    setBusy(true);
    try {
      const row = await submit('/medical/ambulance', { ...location, notifyAll: true });
      setForm(current => ({ ...current, alertClientId: row.clientId }));
      setNotice('Yêu cầu xe cứu thương và bảng tin hỗ trợ đã lưu trên máy, chờ gửi. Theo dõi trạng thái gửi ở đầu màn hình.');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function save(e) {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try {
      await submit('/medical/cases', { ...form, ...location });
      setForm(empty()); setRunner(null); generation.current++;
      setNotice('Ca đã lưu trên máy, chờ gửi. Nội dung trên phiếu đã được xóa.');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function selectCase(row, button) {
    caseOpener.current = button;
    setBusy(true); setError('');
    try {
      const result = await request('/medical/cases/' + row._id);
      if (active.current) {
        setSelected(result.case); setClosing({ outcome: 'CONTINUE', treatment: result.case.treatment || '', hospitalName: '' });
        requestAnimationFrame(() => detailHeading.current?.focus());
      }
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function conclude(e) {
    e.preventDefault(); if (busy) return;
    if (closing.outcome === 'STOP' && !window.confirm(`Xác nhận BIB ${selected.bibNumber || 'chưa rõ BIB'} bỏ cuộc (DNF)? Người chạy sẽ không được xếp hạng hoặc cấp chứng nhận hoàn thành.`)) return;
    setBusy(true); setError('');
    try {
      await submit('/medical/cases/' + selected._id + '/close', closing);
      setSelected(null); setClosing({ outcome: 'CONTINUE', treatment: '', hospitalName: '' });
      returnCaseFocus();
      setNotice('Kết luận đã lưu trên máy, chờ gửi. DNF chỉ cập nhật sau khi server xác nhận.');
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function callAmbulance() {
    if (calling) return;
    const next = ambulanceTap(armedUntil, Date.now()); setArmedUntil(next.armedUntil);
    if (!next.send) return;
    setCalling(true); setError('');
    try { await submit('/medical/ambulance', location); setNotice('Yêu cầu xe cứu thương đã lưu trên máy, chờ gửi. Theo dõi trạng thái gửi ở đầu màn hình.'); }
    catch (e) { setError(e.message); } finally { setCalling(false); }
  }
  async function moreCases() {
    setBusy(true);
    try { const result = await request('/medical/cases?status=' + listStatus + '&afterId=' + nextId); setCases(rows => [...rows, ...result.cases]); setNextId(result.nextId); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function readAudit(beforeId) {
    setBusy(true); setError('');
    try { const result = await request('/medical/access-log' + (beforeId ? '?beforeId=' + beforeId : '')); setAudit(result); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function saveRetention(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const result = await request('/medical/retention', { method: 'PUT', body: JSON.stringify({ days: Number(days) }) });
      setRetention(result); setNotice('Đã cập nhật thời hạn lưu ca và nhật ký.'); setRefresh(n => n + 1);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  if (!allowed) return <p role="alert">Bạn không có quyền mở màn Y tế. Chỉ Y tế và Chủ giải của giải này được xem ca.</p>;
  const closingPending = selected && pending.some(row => row.path === '/medical/cases/' + selected._id + '/close');
  return <div ref={medicalRoot} className={styles.medical} onFocusCapture={syncEmergencySpace}>
    <header className={styles.intro}><Stethoscope aria-hidden="true" size={36} /><div><p className={styles.eyebrow}>Y · CHĂM SÓC NGƯỜI CHẠY</p><h2>An toàn qua từng ca trực</h2><p>Chỉ Y tế và Chủ giải xem được ca. Mỗi lần xem đều có nhật ký tài khoản.</p></div></header>
    <div className={styles.summary}><HeartPulse aria-hidden="true" /><strong>Giải đã ghi {stats.reduce((sum, row) => sum + row.count, 0)} ca</strong><span>Cảm ơn bạn chăm sóc người chạy hôm nay.</span></div>
    <p className={styles.privacy}><ShieldCheck aria-hidden="true" />Liên hệ khẩn cấp lấy từ đúng vé của người chạy. Không có nhóm máu hoặc tiền sử bệnh trong màn này.</p>
    {error && <p role="alert">{error}</p>}<p role="status" aria-live="polite" aria-atomic="true">{notice}</p>
    {owner && <HealthAlerts />}
    {owner && canOpen && <label>Trạm y tế đang xử lý<select value={stationId} onChange={e => { setStationId(e.target.value); setForm(current => ({ ...current, alertClientId: null })); }}><option value="">Chọn trạm y tế</option>{stations.map(row => <option key={row._id} value={row._id}>{row.name} · km {row.km}</option>)}</select></label>}
    {canOpen && <form className={styles.panel} aria-label="Mở ca y tế" autoComplete="off" onSubmit={save}><h3>Mở ca y tế</h3>
      <div className={styles.bib}><label>BIB (nếu biết)<input maxLength={30} value={form.bibNumber} onChange={e => { generation.current++; setForm({ ...form, bibNumber: e.target.value }); setRunner(null); }} /></label><button type="button" disabled={busy || !form.bibNumber.trim()} onClick={findRunner}>Xem liên hệ khẩn cấp</button></div>
      {runner && <EmergencyContact runner={runner} />}
      {!form.bibNumber.trim() && <div><label htmlFor={`${fieldId}-0`}>Mô tả người chưa rõ BIB</label><textarea id={`${fieldId}-0`} required maxLength={500} value={form.unknownDescription} onChange={e => setForm({ ...form, unknownDescription: e.target.value })} /></div>}
      <fieldset className={styles.triage}><legend>Phân loại cấp cứu</legend><div className={styles.choices}>{Object.entries(TRIAGE).map(([value, label]) => <button type="button" key={value} data-triage={value} aria-pressed={form.triage === value} onClick={() => setForm({ ...form, triage: value })}><span className={styles.dot} aria-hidden="true" />{label}{form.triage === value && ' · Đã chọn'}</button>)}</div></fieldset>
      <label>Vấn đề<select required value={form.problem} disabled={busy} onChange={e => chooseProblem(e.target.value)}><option value="">Chọn vấn đề</option>{Object.entries(PROBLEMS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <div><label htmlFor={`${fieldId}-1`}>Ghi chú vấn đề</label><textarea id={`${fieldId}-1`} maxLength={2000} value={form.issue} onChange={e => setForm({ ...form, issue: e.target.value })} /></div>
      <div><label htmlFor={`${fieldId}-2`}>Xử lý ban đầu</label><textarea id={`${fieldId}-2`} maxLength={2000} value={form.treatment} onChange={e => setForm({ ...form, treatment: e.target.value })} /></div>
      <button disabled={busy || owner && !stationId}>Lưu ca y tế</button>
    </form>}
    <section className={styles.panel} aria-label="Danh sách ca y tế"><h3 ref={listHeading} tabIndex={-1}>Ca {listStatus === 'OPEN' ? 'đang mở' : 'đã đóng'}</h3>
      <div className={styles.filters} role="group" aria-label="Lọc ca y tế"><button aria-pressed={listStatus === 'OPEN'} onClick={() => { setListStatus('OPEN'); setRefresh(n => n + 1); }}>Ca đang mở</button><button aria-pressed={listStatus === 'CLOSED'} onClick={() => { setListStatus('CLOSED'); setRefresh(n => n + 1); }}>Ca đã đóng</button><button onClick={() => setRefresh(n => n + 1)}>Làm mới ca</button></div>
      {!cases.length && <p>Chưa có ca trong danh sách này.</p>}
      <div className={styles.caseGrid}>{cases.map(row => <article key={row._id} className={styles.case}><span className={styles.badge} data-triage={row.triage}>{TRIAGE[row.triage]}</span><h4>{row.bibNumber ? 'BIB ' + row.bibNumber : 'Chưa rõ BIB'}</h4><p>{PROBLEMS[row.problem]}</p>{row.unknownDescription && <p>{row.unknownDescription}</p>}<button disabled={busy} onClick={e => selectCase(row, e.currentTarget)}>Mở ca {row.bibNumber || row._id.slice(-6)}</button></article>)}</div>
      {nextId && <button disabled={busy} onClick={moreCases}>Xem thêm ca</button>}
    </section>
    {selected && <section className={styles.panel} aria-label="Chi tiết ca y tế"><h3 ref={detailHeading} tabIndex={-1}>{selected.bibNumber ? 'BIB ' + selected.bibNumber : 'Chưa rõ BIB'} · {TRIAGE[selected.triage]}</h3><p>{PROBLEMS[selected.problem]}</p><p>{selected.unknownDescription}</p><p>Vấn đề: {selected.issue || 'Chưa ghi thêm.'}</p><p>Xử lý: {selected.treatment || 'Chưa ghi.'}</p><EmergencyContact runner={selected} />
      {selected.status === 'OPEN' && canClose ? <form aria-label="Kết luận ca y tế" onSubmit={conclude} autoComplete="off"><div><label htmlFor={`${fieldId}-3`}>Xử lý và ghi chú kết luận</label><textarea id={`${fieldId}-3`} required maxLength={2000} value={closing.treatment} onChange={e => setClosing({ ...closing, treatment: e.target.value })} /></div><label>Kết luận<select value={closing.outcome} onChange={e => setClosing({ ...closing, outcome: e.target.value })}>{Object.entries(OUTCOMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>{closing.outcome === 'HOSPITAL' && <label>Tên bệnh viện<input required maxLength={200} value={closing.hospitalName} onChange={e => setClosing({ ...closing, hospitalName: e.target.value })} /></label>}
        {closing.outcome !== 'CONTINUE' && <p>{selected.bibNumber ? 'Đóng ca sẽ đặt DNF nếu người chạy chưa có kết quả khác.' : 'Chưa có BIB: lưu kết luận y tế, chưa thể đổi kết quả người chạy.'}</p>}
        <button disabled={busy || closingPending}>{closing.outcome === 'STOP' ? 'Xác nhận bỏ cuộc (DNF) và đóng ca' : 'Đóng ca y tế'}</button></form> : <p>{OUTCOMES[selected.outcome]}{selected.hospitalName && ' · ' + selected.hospitalName}</p>}
      <button type="button" className={styles.secondary} onClick={() => { setSelected(null); setClosing({ outcome: 'CONTINUE', treatment: '', hospitalName: '' }); returnCaseFocus(); }}>Ẩn chi tiết ca</button>
    </section>}
    <section className={styles.panel} aria-label="Thống kê y tế ẩn danh"><h3>Thống kê y tế ẩn danh</h3><p>Giữ số ca theo vấn đề và màu phân loại sau khi ca đã tự xóa.</p>{stats.map(row => <p key={row.problem + row.triage}>{PROBLEMS[row.problem]} · {TRIAGE[row.triage]}: {row.count}</p>)}</section>
    <section className={styles.panel} aria-label="Thời hạn và nhật ký y tế"><h3>Thời hạn và nhật ký</h3>{retention && <p>Tự xóa sau {retention.days} ngày tính từ ngày đua · {new Date(retention.purgeAt).toLocaleDateString('vi-VN')}. Áp dụng cho ca, nhật ký truy cập và biên nhận y tế.</p>}
      {owner && <form aria-label="Chỉnh thời hạn y tế" onSubmit={saveRetention}><label>Số ngày lưu ca<input type="number" required min={30} max={180} step={1} disabled={!retention} value={days} onChange={e => setDays(e.target.value)} /></label><button disabled={busy}>Lưu thời hạn</button></form>}
      <button className={styles.secondary} disabled={busy} onClick={() => readAudit()}>Xem nhật ký truy cập</button>
      {audit && <div aria-label="Nhật ký truy cập y tế"><p>Nhật ký chỉ ghi tài khoản, thời gian và mã ca.</p>{audit.entries.map(row => <p key={row._id}>Tài khoản {row.readerName || 'đã ngừng sử dụng'} · <time dateTime={row.accessedAt}>{new Date(row.accessedAt).toLocaleString('vi-VN')}</time> · {row.caseId ? 'Ca ' + row.caseId.slice(-6) : row.action === 'CONTACT' ? 'Tra liên hệ từ vé' : 'Xem nhật ký'}</p>)}{audit.nextId && <button disabled={busy} onClick={() => readAudit(audit.nextId)}>Nhật ký cũ hơn</button>}<button className={styles.secondary} onClick={() => setAudit(null)}>Ẩn nhật ký</button></div>}
    </section>
    <footer ref={emergencyBar} className={styles.ambulance} aria-label="Gọi hỗ trợ khẩn"><button className={styles.call} disabled={!canOpen || calling || owner && !stationId || pending.some(row => row.path === '/medical/ambulance')} onClick={callAmbulance}><Ambulance aria-hidden="true" />{armedUntil ? 'Chạm lần nữa trong 3 giây để gọi' : 'Cần xe cứu thương'}</button>{armedUntil > 0 && <button className={styles.secondary} onClick={() => setArmedUntil(0)}>Hủy</button>}<p>Gửi yêu cầu hỗ trợ tới Phòng điều hành và các máy Y tế, kèm vị trí trạm.</p></footer>
  </div>;
}
