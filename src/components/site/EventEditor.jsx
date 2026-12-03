'use client';
import { useState, useRef, useLayoutEffect } from 'react';
import EventImageUpload from './EventImageUpload';
import BankFields from './BankFields';
import { eventStatuses } from '../../lib/statusLabels';
import { nextEventStatuses } from '../../lib/eventStatus.cjs';
import { eventAddons } from '../../lib/eventAddons.cjs';
import { firstContentError } from '../../backend/lib/eventContent';
import './event-editor.css';
export { eventStatuses };
export function slugify(value) { return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
function localDate(value) { if (!value) return ''; const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16); }
export default function EventEditor({ event, organizations = [], onSave, busy }) {
  const [uploading, setUploading] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState(null);
  const errorId = field => 'error-' + field.replaceAll('.', '-');
  const errorProps = (field, hint) => ({
    'data-content-field': field,
    'aria-invalid': failure?.field === field || undefined,
    'aria-describedby': [hint, failure?.field === field ? errorId(field) : null].filter(Boolean).join(' ') || undefined,
    ref: node => { if (node && failure?.field === field) node.focus(); },
  });
  const errorText = field => failure?.field === field ? <p id={errorId(field)} role="alert" className="notice notice-error">{failure.message}</p> : null;
  const [content, setContent] = useState(() => ({ description: event?.description || '', schedule: (event?.schedule || []).map(({ time, label }) => ({ time, label })), kitPlace: event?.kitPickup?.place || '', kitFrom: localDate(event?.kitPickup?.from), kitTo: localDate(event?.kitPickup?.to), kitNote: event?.kitPickup?.note || '', benefits: [...(event?.benefits || [])], addons: eventAddons(event).map(({ code, name, price, enabled }) => ({ code, name, price, enabled })) }));
  const formRef = useRef(null);
  const rowSequence = useRef(0);
  const rowKeys = useRef(null);
  if (!rowKeys.current) rowKeys.current = Object.fromEntries(['schedule', 'benefits', 'addons'].map(key => [key, content[key].map(() => ++rowSequence.current)]));
  const pendingFocus = useRef(null);
  useLayoutEffect(() => {
    if (pendingFocus.current) {
      formRef.current?.querySelector(pendingFocus.current)?.focus();
      pendingFocus.current = null;
    }
  }, [content]);
  const changeContent = e => { setSaved(false); setFailure(null); setContent(previous => ({ ...previous, [e.target.name]: e.target.value })); };
  const changeRow = (key, index, patch) => { setSaved(false); setFailure(null); setContent(previous => ({ ...previous, [key]: previous[key].map((row, i) => i === index ? (key === 'benefits' ? patch : { ...row, ...patch }) : row) })); };
  const removeRow = (key, index) => {
    setSaved(false); setFailure(null);
    rowKeys.current[key].splice(index, 1);
    const next = Math.min(index, content[key].length - 2);
    const prefix = { schedule: 'schedule-time-', benefits: 'benefit-', addons: 'addon-code-' }[key];
    pendingFocus.current = next >= 0 ? `[name="${prefix}${next}"]` : `[data-add-row="${key}"]`;
    setContent(previous => ({ ...previous, [key]: previous[key].filter((_, i) => i !== index) }));
  };
  const addRow = (key, row) => { rowKeys.current[key].push(++rowSequence.current); setSaved(false); setContent(previous => ({ ...previous, [key]: [...previous[key], row] })); };
  const [value, setValue] = useState({ name: event?.name || '', slug: event?.slug || '', organizerId: event?.organizerId || organizations[0]?._id || '', city: event?.location.city || '', venue: event?.location.venue || '', raceDate: localDate(event?.dateInfo.raceDate), registrationStart: localDate(event?.dateInfo.registrationStart), registrationEnd: localDate(event?.dateInfo.registrationEnd), status: event?.status || 'DRAFT', bannerUrl: event?.bannerUrl || '', logoUrl: event?.logoUrl || '', bankTransferEnabled: event ? event.bankTransferEnabled !== false && Boolean(event.bankAccountInfo?.accountNo) : false, bankBin: event?.bankAccountInfo?.bankBin || '', bankName: event?.bankAccountInfo?.bankName || '', accountNo: event?.bankAccountInfo?.accountNo || '', accountName: event?.bankAccountInfo?.accountName || '' });
  async function saveBank(patch) {
    const result = await onSave(patch);
    if (result?.event) setValue(previous => ({ ...previous, ...result.event.bankAccountInfo, bankTransferEnabled: result.event.bankTransferEnabled }));
    return result;
  }
  const change = e => setValue({ ...value, [e.target.name]: e.target.value });
  const originalClock = localDate(event?.dateInfo.raceDate).slice(11, 16);
  const currentClock = value.raceDate.slice(11, 16);
  const fields = [['name','Tên giải chạy','text'],['slug','Đường dẫn (slug)','text'],['city','Tỉnh / thành phố','text'],['venue','Địa điểm xuất phát','text'],['registrationStart','Bắt đầu đăng ký','datetime-local'],['registrationEnd','Kết thúc đăng ký','datetime-local'],['raceDate','Ngày giờ thi đấu','datetime-local']];
  async function submit(e) {
    e.preventDefault(); setSaved(false);
    const dateValue = value => value ? new Date(value).toISOString() : null;
    const payload = {
      description: content.description, schedule: content.schedule, benefits: content.benefits,
      addons: content.addons.map(row => ({ ...row, price: row.price === '' ? NaN : Number(row.price) })),
      kitPickup: { place: content.kitPlace, note: content.kitNote, from: dateValue(content.kitFrom), to: dateValue(content.kitTo) },
    };
    const invalid = firstContentError(payload);
    setFailure(invalid);
    if (invalid || (e.currentTarget && !e.currentTarget.reportValidity())) return;
    try {
      const result = await onSave({ ...payload,
        bannerUrl: value.bannerUrl, logoUrl: value.logoUrl, name: value.name,
        ...(!event ? { slug: value.slug, organizerId: value.organizerId } : { status: value.status }),
        location: { city: value.city, venue: value.venue },
        dateInfo: Object.fromEntries(['raceDate', 'registrationStart', 'registrationEnd'].map(key => [key, dateValue(value[key])])),
        bankTransferEnabled: value.bankTransferEnabled,
        bankAccountInfo: { bankBin: value.bankBin, bankName: value.bankName, accountNo: value.accountNo, accountName: value.accountName },
      });
      if (result?.error) setFailure(result.error);
      if (result?.event) setSaved(true);
    } catch (error) {
      const data = error.data || error;
      if (data.field) setFailure(data); else throw error;
    }
  }
  return <form ref={formRef} noValidate onSubmit={submit}><fieldset disabled={busy || uploading}><h3 className="form-subheading">Hình ảnh của giải</h3><div className="event-upload-grid">{['banner','logo'].map(kind => <EventImageUpload key={kind} kind={kind} value={value[kind + 'Url']} eventId={event?._id} onChange={url => setValue(previous => ({ ...previous, [kind + 'Url']: url }))} onBusy={setUploading} />)}</div><div className="runner-fields">
    {!event && <label className="field-wide">Đơn vị tổ chức<select required name="organizerId" value={value.organizerId} onChange={change}><option value="">Chọn đơn vị của bạn</option>{organizations.map(org => <option key={org._id} value={org._id}>{org.name}</option>)}</select></label>}
    {fields.map(([name,label,type]) => <label key={name} htmlFor={'event-' + name}>{label}<input id={'event-' + name} name={name} type={type} required readOnly={name === 'slug' && !!event} pattern={name === 'slug' ? '[a-z0-9]+(-[a-z0-9]+)*' : undefined} maxLength={type === 'text' ? 200 : undefined} value={value[name]} onChange={change} onBlur={() => { if (name === 'name' && !value.slug && !event) setValue({ ...value, slug: slugify(value.name) }); }} /></label>)}
    {event && <label>Trạng thái<select name="status" value={value.status} onChange={change}>{[event.status, ...nextEventStatuses(event.status).filter(key => key !== 'COMPLETED' || new Date(event.dateInfo.raceDate) <= new Date())].map(key => <option key={key} value={key}>{eventStatuses[key]}</option>)}</select></label>}
  </div><p className="organizer-hint">Thời gian theo múi giờ trên thiết bị. Bắt đầu đăng ký phải trước kết thúc đăng ký, và không sau ngày thi đấu.</p>
  <div className="event-content-editor">
    <section aria-labelledby="editor-description"><p className="section-index">01 / Câu chuyện đường chạy</p><h3 id="editor-description">Giới thiệu giải</h3><div className="text-field"><label htmlFor="event-description">Mô tả giải</label><textarea id="event-description" name="description" rows={6} maxLength={5000} value={content.description} onChange={changeContent} {...errorProps('description', 'description-limit')} />{errorText('description')}</div><p id="description-limit" className="event-content-hint">{content.description.length}/5.000 ký tự · Chữ thuần, giữ xuống dòng, không dùng HTML.</p></section>
    <section aria-labelledby="editor-schedule"><p className="section-index">02 / Ngày thi đấu</p><h3 id="editor-schedule">Lịch trình trong ngày</h3><p className="event-content-hint">Giờ lịch trình theo Việt Nam. Giờ xuất phát dự kiến lấy từ ngày giờ thi đấu ở trên.</p>
      {content.schedule.map((row, i) => <div className="event-content-row" key={rowKeys.current.schedule[i]}><div className="text-field"><label htmlFor={'schedule-time-' + i}>Giờ mốc {i + 1}</label><input id={'schedule-time-' + i} required type="time" {...errorProps(`schedule.${i}.time`)} name={'schedule-time-' + i} value={row.time} onChange={e => changeRow('schedule', i, { time: e.target.value })} />{errorText(`schedule.${i}.time`)}</div><div className="text-field"><label htmlFor={'schedule-label-' + i}>Nội dung mốc {i + 1}</label><input id={'schedule-label-' + i} required maxLength={120} {...errorProps(`schedule.${i}.label`)} name={'schedule-label-' + i} value={row.label} onChange={e => changeRow('schedule', i, { label: e.target.value })} />{errorText(`schedule.${i}.label`)}<span className="event-content-hint">{row.label.length}/120 ký tự</span></div><button type="button" className="quiet-button" onClick={() => removeRow('schedule', i)}>Xóa mốc {i + 1}</button></div>)}
      <button type="button" className="quiet-button" data-add-row="schedule" {...errorProps('schedule')} disabled={content.schedule.length >= 20} onClick={() => addRow('schedule', { time: '', label: '' })}>Thêm mốc lịch trình</button>{errorText('schedule')}<span className="event-content-hint"> {content.schedule.length}/20 mốc</span>
      {event?.schedule?.length > 0 && content.schedule.length > 0 && originalClock && currentClock && originalClock !== currentClock && <p role="status" className="event-content-hint">Giờ thi đấu đã đổi từ {originalClock} sang {currentClock}. Kiểm lại các mốc xuất phát trong lịch trình.</p>}
    </section>
    <section aria-labelledby="editor-kit"><p className="section-index">03 / Trước vạch xuất phát</p><h3 id="editor-kit">Nhận race kit</h3><div className="runner-fields"><div className="field-wide text-field"><label htmlFor="event-kitPlace">Địa chỉ nhận kit</label><input id="event-kitPlace" maxLength={200} {...errorProps('kitPickup.place')} name="kitPlace" value={content.kitPlace} onChange={changeContent} />{errorText('kitPickup.place')}<span className="event-content-hint">{content.kitPlace.length}/200 ký tự</span></div><div className="text-field"><label htmlFor="event-kitFrom">Nhận kit từ</label><input id="event-kitFrom" type="datetime-local" {...errorProps('kitPickup.from')} name="kitFrom" value={content.kitFrom} onChange={changeContent} />{errorText('kitPickup.from')}</div><div className="text-field"><label htmlFor="event-kitTo">Nhận kit đến</label><input id="event-kitTo" type="datetime-local" {...errorProps('kitPickup.to')} name="kitTo" min={content.kitFrom || undefined} value={content.kitTo} onChange={changeContent} />{errorText('kitPickup.to')}</div><div className="field-wide text-field"><label htmlFor="event-kit-note">Ghi chú nhận kit</label><textarea id="event-kit-note" maxLength={1000} {...errorProps('kitPickup.note')} name="kitNote" value={content.kitNote} onChange={changeContent} />{errorText('kitPickup.note')}<span className="event-content-hint">{content.kitNote.length}/1000 ký tự</span></div></div><p className="event-content-hint">Thời gian nhận kit theo múi giờ trên thiết bị, trang giải hiển thị theo giờ Việt Nam.</p></section>
    <section aria-labelledby="editor-benefits"><p className="section-index">04 / Cùng người chạy</p><h3 id="editor-benefits">Quyền lợi</h3>{content.benefits.map((benefit, i) => <div className="event-content-row" key={rowKeys.current.benefits[i]}><div className="text-field"><label htmlFor={'benefit-' + i}>Quyền lợi {i + 1}</label><input id={'benefit-' + i} required maxLength={120} {...errorProps(`benefits.${i}`)} name={'benefit-' + i} value={benefit} onChange={e => changeRow('benefits', i, e.target.value)} />{errorText(`benefits.${i}`)}</div><button type="button" className="quiet-button" onClick={() => removeRow('benefits', i)}>Xóa quyền lợi {i + 1}</button></div>)}<button type="button" className="quiet-button" data-add-row="benefits" {...errorProps('benefits')} disabled={content.benefits.length >= 15} onClick={() => addRow('benefits', '')}>Thêm quyền lợi</button>{errorText('benefits')}<span className="event-content-hint"> {content.benefits.length}/15 mục · Mỗi mục tối đa 120 ký tự</span></section>
    <section aria-labelledby="editor-addons"><p className="section-index">05 / Trải nghiệm thêm</p><h3 id="editor-addons">Dịch vụ bổ sung</h3><p className="event-content-hint">Chỉ gói đang bật mới được mua. Giá tính theo đồng; nhập 0 cho gói miễn phí. Xóa hết để ngừng bán mọi dịch vụ thêm.</p>
      {content.addons.map((row, i) => <div className="event-addon-editor" key={rowKeys.current.addons[i]}><div className="runner-fields"><div className="text-field"><label htmlFor={'addon-code-' + i}>Mã dịch vụ {i + 1}</label><input id={'addon-code-' + i} required maxLength={40} pattern="[a-zA-Z0-9_.\-]+" {...errorProps(`addons.${i}.code`)} name={'addon-code-' + i} value={row.code} onChange={e => changeRow('addons', i, { code: e.target.value })} />{errorText(`addons.${i}.code`)}<span className="event-content-hint">{row.code.length}/40 ký tự</span></div><div className="text-field"><label htmlFor={'addon-name-' + i}>Tên dịch vụ {i + 1}</label><input id={'addon-name-' + i} required maxLength={80} {...errorProps(`addons.${i}.name`)} name={'addon-name-' + i} value={row.name} onChange={e => changeRow('addons', i, { name: e.target.value })} />{errorText(`addons.${i}.name`)}<span className="event-content-hint">{row.name.length}/80 ký tự</span></div><div className="text-field"><label htmlFor={'addon-price-' + i}>Giá dịch vụ {i + 1} (đ)</label><input id={'addon-price-' + i} required type="number" min="0" max={50000000} step="1" {...errorProps(`addons.${i}.price`)} name={'addon-price-' + i} value={row.price} onChange={e => changeRow('addons', i, { price: e.target.value })} />{errorText(`addons.${i}.price`)}</div><label className="event-addon-toggle"><input type="checkbox" role="switch" {...errorProps(`addons.${i}.enabled`)} name={'addon-enabled-' + i} checked={row.enabled} onChange={e => changeRow('addons', i, { enabled: e.target.checked })} />{errorText(`addons.${i}.enabled`)}Bật dịch vụ {i + 1}</label></div><button type="button" className="quiet-button" onClick={() => removeRow('addons', i)}>Xóa dịch vụ {i + 1}</button></div>)}
      <button type="button" className="quiet-button" data-add-row="addons" {...errorProps('addons')} disabled={content.addons.length >= 6} onClick={() => addRow('addons', { code: '', name: '', price: 0, enabled: true })}>Thêm dịch vụ</button>{errorText('addons')}<span className="event-content-hint"> {content.addons.length}/6 gói</span>
    </section>
  </div>{saved && <p role="status" className="notice">Đã lưu thông tin sự kiện.</p>}<BankFields value={value} onAction={event ? saveBank : undefined} onChange={patch => setValue(previous => ({ ...previous, ...patch }))} /><div className="form-bottom"><button className="button-primary" disabled={busy || uploading}>{busy ? 'Đang lưu...' : event ? 'Lưu thông tin sự kiện' : 'Tạo sự kiện bản nháp'}</button></div></fieldset></form>;
}
