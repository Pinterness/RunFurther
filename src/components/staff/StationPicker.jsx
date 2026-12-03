'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Droplets, HeartPulse, Timer, MapPinCheck, Megaphone, HandHelping } from 'lucide-react';
import { api } from '../../lib/clientApi';
import stationKinds from '../../lib/stationKinds.cjs';
import styles from './StationPicker.module.css';

const icons = { WATER_STATION: Droplets, MEDICAL: HeartPulse, TIMING: Timer, CHECKPOINT: MapPinCheck, MARSHAL: Megaphone, VOLUNTEER: HandHelping };
const byKm = (a, b) => a.km - b.km || a.name.localeCompare(b.name, 'vi');
export default function StationPicker({ role, value = '', endpoint, request = api, onChange, onBusyChange, disabled = false }) {
  const [stations, setStations] = useState([]), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [creating, setCreating] = useState(false), [saving, setSaving] = useState(false), [refresh, setRefresh] = useState(0);
  const [draft, setDraft] = useState({ name: '', km: '' });
  const post = useRef(null), inFlight = useRef(false), messageId = useId();
  const theme = stationKinds.STATION_KINDS[role], Icon = icons[role];
  useEffect(() => {
    const controller = new AbortController();
    setStations([]); setLoading(true); setError(''); setCreating(false); setDraft({ name: '', km: '' });
    request(endpoint, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setStations(result.stations); })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); post.current?.abort(); };
  }, [endpoint, request, role, refresh]);
  async function create() {
    if (inFlight.current || disabled) return;
    const km = Number(draft.km);
    if (!draft.name.trim() || !draft.km.trim() || !Number.isFinite(km) || km < 0) {
      setError('Nhập tên trạm và km là số không âm.'); return;
    }
    const controller = new AbortController(); post.current = controller;
    inFlight.current = true; setSaving(true); onBusyChange?.(true); setError('');
    try {
      const { station } = await request(endpoint, { method: 'POST', signal: controller.signal, body: JSON.stringify({ name: draft.name.trim(), km, kind: role }) });
      if (controller.signal.aborted) return;
      setStations(list => [...list, station].sort(byKm)); onChange(station);
      setCreating(false); setDraft({ name: '', km: '' });
    } catch (error) { if (!controller.signal.aborted) setError(error.message); }
    finally { inFlight.current = false; onBusyChange?.(false); if (!controller.signal.aborted) setSaving(false); }
  }
  const available = stations.filter(station => station.kind === role).sort(byKm);
  const selected = available.find(station => station._id === value);
  return <fieldset className={styles.picker} disabled={disabled || saving} style={{ '--station-bg': theme.background, '--station-text': theme.text, '--station-button': theme.button, '--station-foreground': theme.foreground }}>
    <legend className={styles.legend}>Trạm đường chạy</legend>
    <div className={styles.heading}><span className={styles.badge} aria-hidden="true"><Icon size={24} /><strong>{theme.letter}</strong></span><div><strong>{theme.label}</strong><p>{selected ? `${selected.name} · km ${selected.km.toLocaleString('vi-VN')}` : 'Chọn đúng trạm, cùng nhau giữ nhịp ngày đua.'}</p></div></div>
    <label>Trạm được phân công<select required value={value} disabled={loading || disabled || saving} aria-describedby={messageId} onChange={event => { setError(''); onChange(available.find(station => station._id === event.target.value) || null); }}>
      <option value="">{loading ? 'Đang tải trạm...' : 'Chọn một trạm trong giải'}</option>
      {available.map(station => <option key={station._id} value={station._id}>{station.name} · km {station.km.toLocaleString('vi-VN')}</option>)}
    </select></label>
    <p className={styles.help} id={messageId}>Tên và km được dùng chung cho mọi người cùng trạm.</p>
    {!creating ? <button type="button" className={styles.secondary} disabled={loading} onClick={() => { setCreating(true); setError(''); }}>Tạo trạm mới</button> : <div className={styles.create}>
      <div className={styles.fields}><label>Tên trạm<input value={draft.name} maxLength={150} autoComplete="off" onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="Ví dụ: Trạm nước 2" /></label><label>Km trên đường chạy<input type="number" inputMode="decimal" min={0} step="any" value={draft.km} onChange={event => setDraft({ ...draft, km: event.target.value })} placeholder="5" /></label></div>
      <div className={styles.actions}><button type="button" className={styles.primary} onClick={create}>{saving ? 'Đang lưu trạm...' : 'Lưu trạm'}</button><button type="button" className={styles.secondary} onClick={() => { setCreating(false); setError(''); }}>Hủy tạo trạm</button></div>
    </div>}
    {error && <div className={styles.error} role="alert"><p>{error}</p>{!creating && <button type="button" className={styles.secondary} onClick={() => setRefresh(n => n + 1)}>Tải lại danh sách trạm</button>}</div>}
    <span className={styles.status} role="status">{saving ? 'Đang tạo trạm dùng chung.' : selected ? `Đã chọn ${selected.name}, km ${selected.km.toLocaleString('vi-VN')}.` : ''}</span>
  </fieldset>;
}
