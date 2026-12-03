'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { canCheckin, canIssueKit, useStaff } from './StaffPortal';
const QrScanner = dynamic(() => import('./QrScanner'), { ssr: false });
const eligible = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'];

export default function StaffDesk({ kind }) {
  const { request, staff, reload, operational } = useStaff();
  const kit = kind === 'race-kit', allowed = operational && (kit ? canIssueKit(staff.accountType) : canCheckin(staff.accountType));
  const [query, setQuery] = useState(''), [runners, setRunners] = useState([]), [runner, setRunner] = useState(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  const [scan, setScan] = useState(false), [hasMore, setHasMore] = useState(false), [size, setSize] = useState('M');
  const [history, setHistory] = useState([]);
  const inFlight = useRef(false), abort = useRef(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; abort.current?.abort(); }; }, []);
  useEffect(() => { setRunner(null); setRunners([]); setScan(false); abort.current?.abort(); }, [staff.accountType, operational]);
  function select(item) { setRunner(item); setSize(item.logistics?.shirtSize || 'M'); setMessage(''); }
  async function search(value = query, qr = false) {
    if (!value.trim() || inFlight.current || !allowed) return;
    abort.current?.abort(); const controller = new AbortController(); abort.current = controller;
    setBusy(true); setError(''); setMessage(''); setRunner(null); setRunners([]); setHasMore(false);
    try {
      if (qr && !/^RF-[A-Za-z0-9-]{1,117}$/.test(value.trim())) throw Error('Đây không phải QR vé RunFurther. Hãy quét mã trên Vé của tôi.');
      const data = await request('/search?q=' + encodeURIComponent(value.trim()) + (qr ? '&mode=qr' : ''), { signal: controller.signal });
      if (controller.signal.aborted) return;
      setRunners(data.runners); setHasMore(Boolean(data.hasMore));
      if (data.runners.length === 1) select(data.runners[0]);
      if (!data.runners.length) setMessage('Không tìm thấy vé trong giải này. Kiểm tra lại mã hoặc số BIB.');
    } catch (e) { if (!controller.signal.aborted) { setError(e.message); if ([401,403,409].includes(e.status)) reload(); } }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  async function confirm() {
    if (!runner || inFlight.current || !allowed) return;
    inFlight.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const data = await request('/' + kind, { method: 'POST', body: JSON.stringify({ registrationId: runner._id, ...(kit ? { issuedShirtSize: size } : {}) }) });
      if (!alive.current) return;
      setRunner(data.registration); setMessage(data.message);
      setHistory(list => [{ id: data.registration._id, bib: data.registration.bibNumber, name: data.registration.runnerProfile.fullName, duplicate: kit ? data.alreadyIssued : data.alreadyCheckedIn }, ...list.filter(item => item.id !== data.registration._id)].slice(0, 5));
    } catch (e) { if (alive.current) { setError(e.message); if ([401,403,409].includes(e.status)) reload(); } }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  if (!operational) return <p role="alert" className="notice notice-error">Giải đã kết thúc. Điểm danh và phát race kit đã khóa.</p>;
  if (!allowed) return <p role="alert" className="notice notice-error">Bạn không được phân công {kit ? 'phát race kit' : 'điểm danh'} trong giải này. Chọn Phân công của tôi để xem công việc.</p>;
  const done = runner && (kit ? runner.logistics?.raceKitIssued : runner.logistics?.hasCheckedIn);
  return <section className="staff-panel">
    <div className="staff-section-heading"><div><h2>{kit ? 'Phát race kit' : 'Điểm danh vận động viên'}</h2><p>Quét vé hoặc tìm người chạy, kiểm tra thông tin rồi xác nhận.</p></div><button className="button-primary" disabled={busy} onClick={() => setScan(true)}>Quét QR bằng camera</button></div>
    <form className="staff-search" onSubmit={event => { event.preventDefault(); search(); }}><label>Tìm người chạy<input value={query} minLength={3} maxLength={120} onChange={event => setQuery(event.target.value)} placeholder="Số BIB đầy đủ, họ tên, 4 số cuối điện thoại hoặc mã QR" /></label><button className="quiet-button" disabled={busy || query.trim().length < 3}>{busy ? 'Đang xử lý...' : 'Tra cứu'}</button></form>
    {error && <p className="notice notice-error" role="alert">{error}</p>}{message && <p className="notice" role="status">{message}</p>}
    {hasMore && <p>Có hơn 20 kết quả. Nhập số BIB hoặc thông tin cụ thể hơn.</p>}
    {runners.length > 1 && <div className="staff-results" aria-label="Chọn đúng vận động viên">{runners.map(item => <button type="button" className="quiet-button" key={item._id} disabled={busy} aria-pressed={runner?._id === item._id} onClick={() => select(item)}><strong>{item.bibNumber} · {item.runnerProfile.fullName}</strong><span>{item.categoryId?.name} · {item.runnerProfile.phone}</span></button>)}</div>}
    {runner && <article className="staff-runner"><p className="staff-bib">{runner.bibNumber}</p><h3>{runner.runnerProfile.fullName}</h3><p>{runner.categoryId?.name} · {runner.runnerProfile.phone}</p><p>{runner.logistics?.hasCheckedIn ? 'Đã điểm danh' : 'Chưa điểm danh'} · {runner.logistics?.raceKitIssued ? 'Đã nhận kit' : 'Chưa nhận kit'}</p>
      {!eligible.includes(runner.status) ? <p role="alert">Vé không đủ điều kiện sử dụng (đã hủy hoặc đang chuyển nhượng).</p> : <>
        {kit && <label>Size áo cấp phát<select value={done ? runner.logistics.issuedShirtSize || size : size} disabled={busy || done} onChange={event => setSize(event.target.value)}>{['XS','S','M','L','XL','XXL','2XL','3XL'].map(s => <option key={s}>{s}</option>)}</select></label>}
        <div className="staff-actions"><button className="button-primary" disabled={busy || done} onClick={confirm}>{done ? (kit ? 'Đã phát race kit' : 'Đã điểm danh') : (kit ? 'Xác nhận phát race kit' : 'Xác nhận điểm danh')}</button><button className="quiet-button" disabled={busy} onClick={() => { setRunner(null); setRunners([]); setQuery(''); setMessage(''); setScan(true); }}>Quét người tiếp theo</button></div>
      </>}
    </article>}
    {!!history.length && <section className="staff-history"><h3>Vừa xử lý trong phiên này</h3><ul>{history.map(item => <li key={item.id}>{item.bib} · {item.name}{item.duplicate ? ' · Đã được xử lý trước đó' : ''}</li>)}</ul></section>}
    {scan && <QrScanner onClose={() => setScan(false)} onResult={value => { setScan(false); setQuery(value.slice(0, 120)); search(value, true); }} />}
  </section>;
}
