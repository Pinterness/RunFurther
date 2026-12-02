'use client';
// Khung "Ảnh đại diện" ở /account (P29): tải ảnh lên Cloudinary, đổi ảnh, xóa ảnh, chọn hình có sẵn, và màu nền khi
// chưa có ảnh. Ảnh được thu nhỏ trong trình duyệt (cạnh dài 1024px, vẽ lại qua canvas nên mất luôn EXIF như toạ độ GPS)
// rồi gửi thẳng lên Cloudinary bằng chữ ký do server cấp, nên file không đi qua máy chủ Render.
import { useEffect, useRef, useState } from 'react';
import RunnerAvatar from './RunnerAvatar';
import { api } from '../../lib/clientApi';
import { AVATAR_PRESETS } from '../../lib/avatarPresets.cjs';
import { ageOn } from '../../lib/runnerValidation.cjs';

const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// Ảnh điện thoại thường 3–8 MB; chỉ từ chối file gốc quá lớn, còn lại thu nhỏ trước khi tải.
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_EDGE = 1024;
const GUARDIAN_AGE = 16;
const THEMES = [['forest', 'Rừng xanh'], ['clay', 'Cam đất'], ['ocean', 'Đại dương'], ['plum', 'Tím mận']];
// Vòng đường chạy quanh ảnh xem trước: chu vi để tô theo phần trăm tải lên.
const RING_RADIUS = 72;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

const MESSAGES = {
  type: 'Chỉ nhận ảnh JPG, PNG hoặc WebP.',
  size: 'Ảnh lớn hơn 20 MB. Hãy chọn ảnh nhỏ hơn.',
  decode: 'Không đọc được ảnh này. Hãy thử một ảnh khác.',
  network: 'Mạng bị gián đoạn nên ảnh chưa tải lên. Kiểm tra kết nối rồi bấm "Tải ảnh lên" lần nữa.',
  rejected: 'Máy chủ ảnh không nhận ảnh này. Hãy thử một ảnh JPG hoặc PNG khác.',
};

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
      else reject(Object.assign(new Error(MESSAGES.rejected), { kind: 'rejected' }));
    };
    request.onerror = request.ontimeout = () => reject(Object.assign(new Error(MESSAGES.network), { kind: 'network' }));
    request.send(form);
  });
}

/**
 * @param {{ user: object, birthday?: string, theme: string, onThemeChange: Function, onUserChange: Function }} props
 *   `user`: tài khoản từ /auth/me (có avatarUrl, avatar, avatarGuardianAckAt); `birthday`: ngày sinh 'YYYY-MM-DD' ĐÃ LƯU
 *   trong hồ sơ (không phải ô đang gõ dở), vì server xét ngày sinh đã lưu; `theme`/`onThemeChange`: màu nền đang chọn trong form (lưu cùng nút "Lưu hồ sơ"); `onUserChange`: nhận user mới
 *   sau mỗi lần đổi ảnh.
 */
export default function AvatarEditor({ user, birthday, theme, onThemeChange, onUserChange }) {
  const inputRef = useRef(null), confirmRef = useRef(null);
  // pending: ảnh đã chọn và thu nhỏ, đang chờ bấm "Tải ảnh lên".
  const [pending, setPending] = useState(null), [progress, setProgress] = useState(null), [busy, setBusy] = useState('');
  const [status, setStatus] = useState(''), [error, setError] = useState(''), [confirmingDelete, setConfirmingDelete] = useState(false);
  const [guardianAck, setGuardianAck] = useState(false), [forceGuardian, setForceGuardian] = useState(false);
  // Ảnh đã lên Cloudinary nhưng bước xác nhận với server hỏng: bỏ ảnh thì phải xóa luôn bản tải dở đó.
  const [unconfirmed, setUnconfirmed] = useState(false);

  const age = ageOn(birthday || '');
  // Giống server: chưa khai ngày sinh cũng coi là dưới 16 tuổi. Server đòi xác nhận (400) thì luôn hiện ô tick.
  const missingBirthday = !Number.isFinite(age);
  const needsGuardian = !user.avatarGuardianAckAt && (forceGuardian || !(age >= GUARDIAN_AGE));
  const kind = user.avatar?.kind ?? null;
  const uploading = progress !== null;

  useEffect(() => () => { if (pending) URL.revokeObjectURL(pending.previewUrl); }, [pending]);
  useEffect(() => { if (confirmingDelete) confirmRef.current?.focus(); }, [confirmingDelete]);

  function report(message, isError = false) {
    setStatus(isError ? '' : message);
    setError(isError ? message : '');
  }

  async function pickFile(event) {
    const file = event.target.files?.[0];
    event.target.value = ''; // Chọn lại đúng file cũ vẫn kích hoạt sự kiện.
    if (!file) return;
    setConfirmingDelete(false);
    if (!ACCEPTED_TYPES.includes(file.type)) return report(MESSAGES.type, true);
    if (file.size > MAX_SOURCE_BYTES) return report(MESSAGES.size, true);
    setBusy('shrink'); report('');
    try {
      const blob = await shrinkImage(file);
      setPending({ blob, previewUrl: URL.createObjectURL(blob) });
      report('Đã chọn ảnh. Xem trước rồi bấm "Tải ảnh lên".');
    } catch {
      report(MESSAGES.decode, true);
    } finally { setBusy(''); }
  }

  async function upload() {
    if (!pending) return;
    if (needsGuardian && !guardianAck) return;
    setBusy('upload'); setProgress(0); report('Đang tải ảnh lên...');
    try {
      // Chỉ gửi đúng trạng thái ô tick lúc bấm, không tự gửi true.
      const ticket = await api('/auth/me/avatar/signature', { method: 'POST', body: JSON.stringify(needsGuardian ? { guardianAck } : {}) });
      const result = await sendToCloudinary(ticket, pending.blob, setProgress);
      setUnconfirmed(true);
      const data = await api('/auth/me/avatar', { method: 'PUT', body: JSON.stringify({ public_id: result.public_id, version: result.version, signature: result.signature }) });
      onUserChange(data.user);
      setPending(null); setUnconfirmed(false);
      report('Đã cập nhật ảnh đại diện.');
    } catch (failure) {
      if (failure.code === 'AVATAR_GUARDIAN_REQUIRED') setForceGuardian(true);
      report(failure.message || MESSAGES.network, true);
    } finally { setBusy(''); setProgress(null); }
  }

  /** Bỏ ảnh đang xem trước. Nếu ảnh đã lên Cloudinary mà chưa xác nhận được, xóa luôn bản tải dở (server dọn mã ảnh cố định). */
  async function discard() {
    if (!unconfirmed) { setPending(null); report('Đã bỏ ảnh vừa chọn.'); return; }
    setBusy('delete'); report('');
    try {
      const data = await api('/auth/me/avatar', { method: 'DELETE' });
      onUserChange(data.user);
      setPending(null); setUnconfirmed(false);
      report('Đã bỏ ảnh và xóa bản đã tải dở trên máy chủ ảnh.');
    } catch (failure) { report(failure.message, true); } finally { setBusy(''); }
  }

  async function removePhoto() {
    setBusy('delete'); report('');
    try {
      const data = await api('/auth/me/avatar', { method: 'DELETE' });
      onUserChange(data.user);
      setConfirmingDelete(false);
      report('Đã xóa ảnh đại diện. Avatar quay về chữ viết tắt.');
    } catch (failure) { report(failure.message, true); } finally { setBusy(''); }
  }

  async function choosePreset(preset) {
    setBusy('preset'); setConfirmingDelete(false); report('');
    try {
      const data = await api('/auth/me/avatar/preset', { method: 'PUT', body: JSON.stringify({ presetId: preset.id }) });
      onUserChange(data.user);
      setPending(null);
      report(`Đã chọn hình "${preset.label}".`);
    } catch (failure) { report(failure.message, true); } finally { setBusy(''); }
  }

  const shownUrl = pending?.previewUrl ?? user.avatarUrl;
  const offset = RING_LENGTH * (1 - (progress ?? 0) / 100);
  return <aside className="avatar-editor" aria-labelledby="avatar-editor-heading">
    <div className={`avatar-stage${uploading ? ' is-uploading' : ''}${pending ? ' is-preview' : ''}`}>
      <svg className="avatar-track" viewBox="0 0 160 160" aria-hidden="true">
        <circle className="avatar-track-lane" cx="80" cy="80" r={RING_RADIUS} />
        {uploading && <circle className="avatar-track-run" cx="80" cy="80" r={RING_RADIUS} strokeDasharray={RING_LENGTH} strokeDashoffset={offset} />}
      </svg>
      <RunnerAvatar large standalone name={user.fullName} theme={theme} src={shownUrl} />
      {uploading && <div className="avatar-progress" role="progressbar" aria-label="Tiến độ tải ảnh đại diện" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>{progress}%</div>}
    </div>
    {pending && <p className="avatar-crop-note">Ảnh sẽ được cắt vuông quanh khuôn mặt, nên có thể hơi khác khung xem trước.</p>}

    <h3 id="avatar-editor-heading">Ảnh đại diện</h3>

    {needsGuardian && <div className="avatar-guardian">
      <p>{missingBirthday
        ? 'Hồ sơ chưa có ngày sinh đã lưu, nên RunFurther tạm coi bạn như người dưới 16 tuổi. Hãy thêm ngày sinh rồi bấm "Lưu hồ sơ"; nếu bạn dưới 16 tuổi, bạn có thể dùng hình minh họa bên dưới thay cho ảnh mặt thật.'
        : 'Bạn chưa đủ 16 tuổi. Bạn có thể dùng hình minh họa bên dưới thay cho ảnh mặt thật.'}</p>
      <label><input type="checkbox" checked={guardianAck} onChange={event => setGuardianAck(event.target.checked)} /> Bố mẹ đã biết mình đổi ảnh đại diện</label>
    </div>}

    <input ref={inputRef} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" hidden onChange={pickFile} aria-label="Chọn ảnh đại diện" />
    <div className="avatar-actions">
      {pending
        ? <>
          <button type="button" className="button-primary" disabled={Boolean(busy) || (needsGuardian && !guardianAck)} onClick={upload}>{busy === 'upload' ? 'Đang tải lên...' : 'Tải ảnh lên'}</button>
          <button type="button" className="quiet-button" disabled={Boolean(busy)} onClick={discard}>{busy === 'delete' ? 'Đang xóa bản tải dở...' : 'Bỏ ảnh này'}</button>
        </>
        : <>
          <button type="button" className="button-primary" disabled={Boolean(busy) || (needsGuardian && !guardianAck)} onClick={() => inputRef.current?.click()}>
            {busy === 'shrink' ? 'Đang chuẩn bị ảnh...' : kind === 'upload' ? 'Đổi ảnh' : 'Chọn ảnh từ máy'}
          </button>
          {kind && !confirmingDelete && <button type="button" className="quiet-button" disabled={Boolean(busy)} onClick={() => setConfirmingDelete(true)}>Xóa ảnh</button>}
        </>}
    </div>
    {confirmingDelete && <div className="avatar-confirm" role="group" aria-labelledby="avatar-confirm-text">
      <p id="avatar-confirm-text">{kind === 'upload' ? 'Xóa hẳn ảnh này khỏi máy chủ ảnh? Không khôi phục lại được.' : 'Bỏ hình có sẵn này và quay về chữ viết tắt?'}</p>
      <button ref={confirmRef} type="button" className="button-danger" disabled={Boolean(busy)} onClick={removePhoto}>{busy === 'delete' ? 'Đang xóa...' : 'Xóa ảnh'}</button>
      <button type="button" className="quiet-button" disabled={Boolean(busy)} onClick={() => setConfirmingDelete(false)}>Giữ lại</button>
    </div>}

    {/* Hai vùng đọc tự động luôn nằm sẵn trong DOM để trình đọc màn hình bắt được thay đổi. Dùng aria-live thay cho
        role status/alert: tab hồ sơ đã có vùng status của form "Lưu hồ sơ", thêm vai trò trùng thì khó phân biệt. */}
    <p aria-live="polite" aria-atomic="true" className="avatar-status">{status}</p>
    <p aria-live="assertive" aria-atomic="true" className="avatar-error">{error}</p>

    <p className="avatar-help">JPG, PNG hoặc WebP. Ảnh hiện ở góc trên trang; nếu bạn bật hồ sơ cộng đồng thì thành viên đã đăng nhập còn thấy ảnh ở hồ sơ, bài đăng, bình luận và tin nhắn.</p>

    <h4 id="avatar-presets-heading">Hoặc chọn một hình có sẵn</h4>
    <div className="avatar-presets" role="group" aria-labelledby="avatar-presets-heading">
      {AVATAR_PRESETS.map(preset => {
        const selected = kind === 'preset' && user.avatar?.presetId === preset.id;
        return <button key={preset.id} type="button" className="avatar-preset" aria-label={preset.label} aria-pressed={selected} disabled={Boolean(busy)} onClick={() => choosePreset(preset)}>
          <img src={`/avatars/${preset.id}.svg`} alt="" width={96} height={96} loading="lazy" />
        </button>;
      })}
    </div>
    {kind === 'upload' && <p className="avatar-help">Chọn hình có sẵn thì ảnh bạn tự tải sẽ bị xóa hẳn.</p>}

    <h4 id="avatar-theme-heading">Màu nền khi chưa có ảnh</h4>
    <div className="avatar-swatches" role="group" aria-labelledby="avatar-theme-heading">{THEMES.map(([value, label]) => <button key={value} type="button" className={'swatch swatch-' + value} aria-label={label} aria-pressed={theme === value} onClick={() => onThemeChange(value)}><span aria-hidden="true">{theme === value ? '✓' : ''}</span></button>)}</div>
    <p className="avatar-help">Màu được lưu khi bấm "Lưu hồ sơ".</p>
  </aside>;
}
