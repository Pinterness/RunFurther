'use client';
// Khung "Ảnh đại diện" ở /account (P29): tải ảnh lên Cloudinary, đổi ảnh, xóa ảnh, chọn hình có sẵn, và màu nền khi
// chưa có ảnh. Ảnh được thu nhỏ trong trình duyệt (cạnh dài 1024px, vẽ lại qua canvas nên mất luôn EXIF như toạ độ GPS)
// rồi gửi thẳng lên Cloudinary bằng chữ ký do server cấp, nên file không đi qua máy chủ Render.
// Trợ năng: nút đang bận dùng aria-disabled (không dùng disabled) để focus bàn phím không rơi về đầu trang, và sau mỗi
// thao tác focus được đưa tới nút kế tiếp hợp lý (WCAG 2.4.3, soát 12-02).
import { useEffect, useRef, useState } from 'react';
import RunnerAvatar from './RunnerAvatar';
import { api } from '../../lib/clientApi';
import { AVATAR_PRESETS } from '../../lib/avatarPresets.cjs';
import { ageOn } from '../../lib/runnerValidation.cjs';

const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// Ảnh điện thoại thường 3–8 MB; chỉ từ chối file gốc quá nặng, còn lại thu nhỏ trước khi tải.
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_EDGE = 1024;
const GUARDIAN_AGE = 16;
const THEMES = [['forest', 'Rừng xanh'], ['clay', 'Cam đất'], ['ocean', 'Đại dương'], ['plum', 'Tím mận']];
// Vòng đường chạy quanh ảnh xem trước: chu vi để tô theo phần trăm tải lên.
const RING_RADIUS = 72;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const MESSAGES = {
  type: 'Chỉ nhận ảnh JPG, PNG hoặc WebP.',
  size: 'Ảnh nặng hơn 20 MB. Hãy chọn ảnh nhẹ hơn.',
  decode: 'Không đọc được ảnh này. Hãy thử một ảnh khác.',
  network: 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.',
  uploadNetwork: 'Mạng bị gián đoạn nên ảnh chưa tải lên. Kiểm tra kết nối rồi bấm "Tải ảnh lên" lần nữa.',
  rejected: 'Máy chủ ảnh không nhận ảnh này. Hãy thử lại sau ít phút hoặc chọn ảnh khác.',
  unsaved: 'Ảnh đã lên máy chủ ảnh nhưng chưa lưu được vào hồ sơ. Bấm "Tải ảnh lên" lần nữa, hoặc "Bỏ ảnh này" để xóa bản tải dở.',
};

/** Câu báo tiếng Việt cho một lỗi: lỗi mạng của fetch (TypeError "Failed to fetch") không được hiện nguyên văn. */
function readable(failure, fallback = MESSAGES.network) {
  if (!failure || failure instanceof TypeError || !failure.message) return fallback;
  return failure.message;
}

/** Thu nhỏ ảnh về cạnh dài tối đa 1024px và xuất JPEG. Vẽ lại qua canvas nên metadata EXIF của ảnh gốc không đi theo. */
async function shrinkImage(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  // Nền trắng cho ảnh PNG trong suốt, vì JPEG không có kênh trong suốt (nếu không sẽ thành nền đen).
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('canvas'))), 'image/jpeg', 0.86));
}

/** Gửi ảnh thẳng lên Cloudinary. Dùng XMLHttpRequest vì fetch chưa báo được tiến độ tải lên. */
function sendToCloudinary({ uploadUrl, fields }, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, String(value));
    form.append('file', blob, 'avatar.jpg');
    const request = new XMLHttpRequest();
    request.open('POST', uploadUrl);
    request.timeout = 60_000;
    request.upload.onprogress = event => { if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100)); };
    request.onload = () => {
      let data = null;
      try { data = JSON.parse(request.responseText); } catch { data = null; }
      if (request.status >= 200 && request.status < 300 && data?.public_id) resolve(data);
      else reject(new Error(MESSAGES.rejected));
    };
    request.onerror = request.ontimeout = () => reject(new Error(MESSAGES.uploadNetwork));
    request.send(form);
  });
}

/**
 * @param {{ user: object, birthday?: string, theme: string, onThemeChange: Function, onUserChange: Function }} props
 *   `user`: tài khoản từ /auth/me (có avatarUrl, avatar, avatarGuardianAckAt); `birthday`: ngày sinh 'YYYY-MM-DD' ĐÃ LƯU
 *   trong hồ sơ (không phải ô đang gõ dở), vì server xét ngày sinh đã lưu; `theme`/`onThemeChange`: màu nền đang chọn
 *   trong form (lưu cùng nút "Lưu hồ sơ"); `onUserChange`: nhận user mới sau mỗi lần đổi ảnh.
 */
export default function AvatarEditor({ user, birthday, theme, onThemeChange, onUserChange }) {
  const inputRef = useRef(null);
  // Các nút nhận focus sau một thao tác; focusNext ghi tên nút, effect bên dưới focus nó sau khi giao diện vẽ xong.
  const refs = { pick: useRef(null), upload: useRef(null), remove: useRef(null), confirm: useRef(null), presetConfirm: useRef(null), presets: useRef({}) };
  const [focusNext, setFocusNext] = useState(null);
  // pending: ảnh đã chọn và thu nhỏ, đang chờ bấm "Tải ảnh lên".
  const [pending, setPending] = useState(null), [progress, setProgress] = useState(null), [busy, setBusy] = useState('');
  const [status, setStatus] = useState(''), [error, setError] = useState(''), [confirmingDelete, setConfirmingDelete] = useState(false);
  // Đang có ảnh tự tải mà bấm một hình có sẵn: hỏi lại trước, vì ảnh tự tải sẽ bị xóa hẳn.
  const [presetToConfirm, setPresetToConfirm] = useState(null);
  const [guardianAck, setGuardianAck] = useState(false), [forceGuardian, setForceGuardian] = useState(false);
  // Ảnh đã lên Cloudinary nhưng bước xác nhận với server hỏng: bỏ ảnh thì phải xóa luôn bản tải dở đó.
  const [unconfirmed, setUnconfirmed] = useState(false);
  // Mỗi câu báo một khóa mới: cùng một lỗi lặp lại vẫn thay nút chữ trong vùng aria-live, nên trình đọc màn hình đọc lại.
  const [noticeKey, setNoticeKey] = useState(0);

  const age = ageOn(birthday || '');
  // Giống server: chưa khai ngày sinh cũng coi là dưới 16 tuổi. Server đòi xác nhận (400) thì luôn hiện ô tick.
  const missingBirthday = !Number.isFinite(age) && !forceGuardian;
  const needsGuardian = !user.avatarGuardianAckAt && (forceGuardian || !(age >= GUARDIAN_AGE));
  const blocked = needsGuardian && (missingBirthday || !guardianAck);
  const kind = user.avatar?.kind ?? null;
  const uploading = progress !== null;

  useEffect(() => () => { if (pending) URL.revokeObjectURL(pending.previewUrl); }, [pending]);
  useEffect(() => {
    if (!focusNext) return;
    const target = focusNext.startsWith('preset:') ? refs.presets.current[focusNext.slice(7)] : refs[focusNext]?.current;
    (target ?? refs.pick.current)?.focus();
    setFocusNext(null);
  });

  function report(message, isError = false) {
    setStatus(isError ? '' : message);
    setError(isError ? message : '');
    setNoticeKey(key => key + 1);
  }
  // Nút đang bận vẫn giữ focus (aria-disabled), nên mọi thao tác tự chặn khi đang bận.
  const guard = action => (...args) => { if (!busy) action(...args); };

  async function pickFile(event) {
    const file = event.target.files?.[0];
    event.target.value = ''; // Chọn lại đúng file cũ vẫn kích hoạt sự kiện.
    if (!file) return;
    setConfirmingDelete(false); setPresetToConfirm(null);
    if (!ACCEPTED_TYPES.includes(file.type)) return report(MESSAGES.type, true);
    if (file.size > MAX_SOURCE_BYTES) return report(MESSAGES.size, true);
    setBusy('shrink'); report('');
    try {
      const blob = await shrinkImage(file);
      setPending({ blob, previewUrl: URL.createObjectURL(blob) });
      report('Đã chọn ảnh. Xem trước rồi bấm "Tải ảnh lên".');
      setFocusNext('upload');
    } catch {
      report(MESSAGES.decode, true);
    } finally { setBusy(''); }
  }

  async function upload() {
    if (!pending || blocked) return;
    setBusy('upload'); setProgress(0); report('Đang tải ảnh lên...');
    let reached = false;
    try {
      // Chỉ gửi đúng trạng thái ô tick lúc bấm, không tự gửi true.
      const ticket = await api('/auth/me/avatar/signature', { method: 'POST', body: JSON.stringify(needsGuardian ? { guardianAck } : {}) });
      const result = await sendToCloudinary(ticket, pending.blob, setProgress);
      reached = true; setUnconfirmed(true);
      const data = await api('/auth/me/avatar', { method: 'PUT', body: JSON.stringify({ public_id: result.public_id, version: result.version, signature: result.signature }) });
      onUserChange(data.user);
      setPending(null); setUnconfirmed(false);
      report(kind === 'upload' ? 'Đã đổi ảnh đại diện.' : 'Đã cập nhật ảnh đại diện.');
      setFocusNext('pick');
    } catch (failure) {
      if (failure.code === 'AVATAR_GUARDIAN_REQUIRED') setForceGuardian(true);
      // Server đã kiểm và từ chối ảnh (đồng thời xóa nó): bỏ khung xem trước, để không bấm "Tải ảnh lên" gửi lại đúng ảnh hỏng.
      if (failure.code === 'AVATAR_INVALID' && reached) { setPending(null); setUnconfirmed(false); setFocusNext('pick'); }
      report(reached && (failure instanceof TypeError || !failure.status) ? MESSAGES.unsaved : readable(failure), true);
    } finally { setBusy(''); setProgress(null); }
  }

  /**
   * Bỏ ảnh đang xem trước. Nếu ảnh đã lên Cloudinary mà chưa xác nhận được, xóa luôn bản tải dở qua DELETE
   * /auth/me/avatar/pending: chỉ dọn mã chờ, ảnh đại diện đang dùng giữ nguyên (soát lần 2, 12-02: trước đây nút này gọi
   * DELETE /auth/me/avatar nên xóa luôn ảnh đang dùng).
   */
  async function discard() {
    if (!unconfirmed) { setPending(null); report('Đã bỏ ảnh vừa chọn.'); setFocusNext('pick'); return; }
    setBusy('discard'); report('');
    try {
      const data = await api('/auth/me/avatar/pending', { method: 'DELETE' });
      onUserChange(data.user);
      setPending(null); setUnconfirmed(false);
      report('Đã bỏ ảnh vừa tải dở và xóa bản trên máy chủ ảnh.' + (kind ? ' Ảnh đại diện đang dùng giữ nguyên.' : ''));
      setFocusNext('pick');
    } catch (failure) { report(readable(failure), true); } finally { setBusy(''); }
  }

  async function removePhoto() {
    setBusy('delete'); report('');
    try {
      const data = await api('/auth/me/avatar', { method: 'DELETE' });
      onUserChange(data.user);
      setConfirmingDelete(false);
      report(kind === 'preset' ? 'Đã bỏ hình có sẵn. Từ giờ hiện chữ cái đầu của tên bạn.' : 'Đã xóa ảnh đại diện. Từ giờ hiện chữ cái đầu của tên bạn.');
      setFocusNext('pick');
    } catch (failure) { report(readable(failure), true); } finally { setBusy(''); }
  }

  // Khung xác nhận (nếu có) chỉ đóng khi server trả lời: nút "Dùng hình này" đang giữ focus, gỡ nó sớm thì focus rơi
  // về đầu trang trong lúc chờ.
  async function choosePreset(preset) {
    setBusy('preset'); setConfirmingDelete(false); report('');
    try {
      const data = await api('/auth/me/avatar/preset', { method: 'PUT', body: JSON.stringify({ presetId: preset.id }) });
      onUserChange(data.user);
      setPending(null);
      report(`Đã chọn hình "${preset.label}".`);
    } catch (failure) { report(readable(failure), true); } finally { setBusy(''); setPresetToConfirm(null); setFocusNext('preset:' + preset.id); }
  }

  function askPreset(preset) {
    if (kind !== 'upload') return choosePreset(preset);
    setConfirmingDelete(false); setPresetToConfirm(preset); report('');
    setFocusNext('presetConfirm');
  }
  function cancelDelete() { setConfirmingDelete(false); setFocusNext('remove'); }
  function cancelPreset() { const id = presetToConfirm?.id; setPresetToConfirm(null); setFocusNext(id ? 'preset:' + id : 'pick'); }
  const onEscape = cancel => event => { if (event.key === 'Escape') { event.stopPropagation(); cancel(); } };

  const shownUrl = pending?.previewUrl ?? user.avatarUrl;
  const offset = RING_LENGTH * (1 - (progress ?? 0) / 100);
  const busyProps = name => ({ 'aria-disabled': busy || (name === 'blocked' && blocked) ? 'true' : undefined });
  return <aside className="avatar-editor" aria-labelledby="avatar-editor-heading">
    <div className={`avatar-stage${uploading ? ' is-uploading' : ''}${pending ? ' is-preview' : ''}`}>
      <svg className="avatar-track" viewBox="0 0 160 160" aria-hidden="true">
        <circle className="avatar-track-lane" cx="80" cy="80" r={RING_RADIUS} />
        {uploading && <circle className="avatar-track-run" cx="80" cy="80" r={RING_RADIUS} strokeDasharray={RING_LENGTH} strokeDashoffset={offset} />}
      </svg>
      <RunnerAvatar large standalone name={user.fullName} theme={theme} src={shownUrl} label={pending ? 'Ảnh xem trước, chưa lưu' : undefined} />
      {uploading && <div className="avatar-progress" role="progressbar" aria-label="Tiến độ tải ảnh đại diện" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>{progress}%</div>}
    </div>
    {pending && <p className="avatar-crop-note">Ảnh sẽ được cắt vuông quanh khuôn mặt, nên có thể hơi khác khung xem trước.</p>}

    <h3 id="avatar-editor-heading">Ảnh đại diện</h3>

    {needsGuardian && <div className="avatar-guardian" id="avatar-guardian-note">
      {missingBirthday
        ? <>
          <p>Hồ sơ chưa có ngày sinh đã lưu. Hãy thêm ngày sinh rồi bấm "Lưu hồ sơ" để tải ảnh lên; trong lúc đó bạn vẫn chọn được hình có sẵn bên dưới.</p>
          <button type="button" className="text-action" onClick={() => document.getElementById('profile-runner-birthday')?.focus()}>Thêm ngày sinh</button>
        </>
        : <>
          <p>Bạn chưa đủ 16 tuổi. Muốn tải ảnh từ máy, hãy báo bố mẹ rồi tick ô bên dưới; hoặc chọn một hình minh họa có sẵn.</p>
          {/* Khung này nằm trong form "Lưu hồ sơ": chặn Enter để ô tick không gửi cả form. */}
          <label><input type="checkbox" checked={guardianAck} onChange={event => setGuardianAck(event.target.checked)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} /> Bố mẹ đã biết mình đổi ảnh đại diện</label>
        </>}
    </div>}

    <input ref={inputRef} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" hidden onChange={pickFile} aria-label="Chọn ảnh đại diện" />
    <div className="avatar-actions">
      {pending
        ? <>
          <button ref={refs.upload} type="button" className="button-primary" {...busyProps('blocked')} aria-describedby={blocked ? 'avatar-guardian-note' : undefined} onClick={guard(upload)}>{busy === 'upload' ? 'Đang tải lên...' : 'Tải ảnh lên'}</button>
          <button type="button" className="quiet-button" {...busyProps()} onClick={guard(discard)}>{busy === 'discard' ? 'Đang xóa bản tải dở...' : 'Bỏ ảnh này'}</button>
        </>
        : <>
          <button ref={refs.pick} type="button" className="button-primary" {...busyProps('blocked')} aria-describedby={blocked ? 'avatar-guardian-note' : undefined} onClick={guard(() => { if (!blocked) inputRef.current?.click(); })}>
            {busy === 'shrink' ? 'Đang chuẩn bị ảnh...' : kind === 'upload' ? 'Đổi ảnh' : 'Chọn ảnh từ máy'}
          </button>
          {kind && !confirmingDelete && <button ref={refs.remove} type="button" className="quiet-button" {...busyProps()} onClick={guard(() => { setPresetToConfirm(null); setConfirmingDelete(true); setFocusNext('confirm'); })}>{kind === 'preset' ? 'Bỏ hình có sẵn' : 'Xóa ảnh'}</button>}
        </>}
    </div>
    {confirmingDelete && <div className="avatar-confirm" role="group" aria-labelledby="avatar-confirm-text" onKeyDown={onEscape(cancelDelete)}>
      <p id="avatar-confirm-text">{kind === 'upload' ? 'Xóa hẳn ảnh này khỏi máy chủ ảnh? Không khôi phục lại được.' : 'Bỏ hình có sẵn này và quay về chữ cái đầu của tên?'}</p>
      <button ref={refs.confirm} type="button" className="button-danger" {...busyProps()} onClick={guard(removePhoto)}>{busy === 'delete' ? 'Đang xóa...' : kind === 'upload' ? 'Xóa ảnh' : 'Bỏ hình'}</button>
      <button type="button" className="quiet-button" {...busyProps()} onClick={guard(cancelDelete)}>Giữ lại</button>
    </div>}

    {/* Hai vùng đọc tự động luôn nằm sẵn trong DOM để trình đọc màn hình bắt được thay đổi. Dùng aria-live thay cho
        role status/alert: tab hồ sơ đã có vùng status của form "Lưu hồ sơ", thêm vai trò trùng thì khó phân biệt. */}
    <p aria-live="polite" aria-atomic="true" className="avatar-status"><span key={noticeKey}>{status}</span></p>
    <p aria-live="assertive" aria-atomic="true" className="avatar-error"><span key={noticeKey}>{error}</span></p>

    <p className="avatar-help">JPG, PNG hoặc WebP. Ảnh hiện ở nút tài khoản trên thanh đầu trang; nếu bạn bật hồ sơ cộng đồng, thành viên đã đăng nhập còn thấy ảnh ở hồ sơ, bài đăng và danh sách tin nhắn.</p>

    <h4 id="avatar-presets-heading">Hoặc chọn một hình có sẵn</h4>
    {kind === 'upload' && <p className="avatar-help" id="avatar-presets-warning">Chọn hình có sẵn thì ảnh bạn tự tải sẽ bị xóa hẳn.</p>}
    <div className="avatar-presets" role="group" aria-labelledby="avatar-presets-heading" aria-describedby={kind === 'upload' ? 'avatar-presets-warning' : undefined}>
      {AVATAR_PRESETS.map(preset => {
        const selected = kind === 'preset' && user.avatar?.presetId === preset.id;
        return <button key={preset.id} ref={node => { refs.presets.current[preset.id] = node; }} type="button" className="avatar-preset" aria-label={preset.label} aria-pressed={selected} {...busyProps()} onClick={guard(() => askPreset(preset))}>
          <img src={`/avatars/${preset.id}.svg`} alt="" width={96} height={96} loading="lazy" />
        </button>;
      })}
    </div>
    {presetToConfirm && <div className="avatar-confirm" role="group" aria-labelledby="avatar-preset-confirm-text" onKeyDown={onEscape(cancelPreset)}>
      <p id="avatar-preset-confirm-text">Dùng hình "{presetToConfirm.label}"? Ảnh bạn tự tải sẽ bị xóa hẳn khỏi máy chủ ảnh.</p>
      <button ref={refs.presetConfirm} type="button" className="button-danger" {...busyProps()} onClick={guard(() => choosePreset(presetToConfirm))}>{busy === 'preset' ? 'Đang đổi...' : 'Dùng hình này'}</button>
      <button type="button" className="quiet-button" {...busyProps()} onClick={guard(cancelPreset)}>Giữ ảnh của tôi</button>
    </div>}

    <h4 id="avatar-theme-heading">Màu nền khi chưa có ảnh</h4>
    <div className="avatar-swatches" role="group" aria-labelledby="avatar-theme-heading">{THEMES.map(([value, label]) => <button key={value} type="button" className={'swatch swatch-' + value} aria-label={label} aria-pressed={theme === value} onClick={() => onThemeChange(value)}><span aria-hidden="true">{theme === value ? '✓' : ''}</span></button>)}</div>
    <p className="avatar-help">Màu được lưu khi bấm "Lưu hồ sơ".</p>
  </aside>;
}
