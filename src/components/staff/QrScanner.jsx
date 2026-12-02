'use client';
import { useEffect, useRef, useState } from 'react';
import Modal from '../site/Modal';

let decoder;
async function decode(source, width, height, max = 960) {
  decoder ||= import('jsqr').then(module => module.default);
  const jsQR = await decoder;
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'attemptBoth' })?.data;
}
export default function QrScanner({ onResult, onClose }) {
  const video = useRef(null), stream = useRef(null), timer = useRef(null), generation = useRef(0);
  const found = useRef(onResult), alive = useRef(true);
  found.current = onResult;
  const [running, setRunning] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const facing = useRef('environment');
  function stop() {
    generation.current++; clearTimeout(timer.current);
    stream.current?.getTracks().forEach(track => track.stop()); stream.current = null;
    if (video.current) video.current.srcObject = null;
    if (alive.current) { setRunning(false); setBusy(false); }
  }
  async function start() {
    stop(); const current = generation.current;
    setError(''); setBusy(true);
    try {
      if (!window.isSecureContext) throw Error('Camera cần HTTPS. Bạn vẫn có thể chọn ảnh QR hoặc nhập BIB.');
      if (!navigator.mediaDevices?.getUserMedia) throw Error('Trình duyệt này không mở được camera. Hãy chọn ảnh QR hoặc nhập BIB.');
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing.current }, width: { ideal: 1280 } }, audio: false });
      if (!alive.current || current !== generation.current) { media.getTracks().forEach(track => track.stop()); return; }
      stream.current = media; video.current.srcObject = media; await video.current.play();
      if (current !== generation.current) return;
      setRunning(true); setBusy(false);
      async function frame() {
        if (current !== generation.current || !alive.current) return;
        try {
          if (video.current?.readyState >= 2) {
            const value = await decode(video.current, video.current.videoWidth, video.current.videoHeight);
            if (current !== generation.current || !alive.current) return;
            if (value) { stop(); found.current(value); return; }
          }
          timer.current = setTimeout(frame, 160);
        } catch { if (current === generation.current && alive.current) { stop(); setError('Không đọc được camera. Hãy thử lại hoặc chọn ảnh QR.'); } }
      }
      frame();
    } catch (e) {
      if (current !== generation.current || !alive.current) return;
      stop(); setError(e.name === 'NotAllowedError' ? 'Chưa được cấp quyền camera. Cho phép camera trong cài đặt trình duyệt, rồi thử lại.' : e.name === 'NotFoundError' ? 'Không tìm thấy camera. Hãy chọn ảnh QR hoặc nhập BIB.' : e.message || 'Camera đang bận. Hãy thử lại.');
    }
  }
  useEffect(() => {
    alive.current = true; start();
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => { alive.current = false; stop(); document.removeEventListener('visibilitychange', hide); };
    // A scanner owns one stream; callbacks are read through refs, not effect dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function readImage(event) {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    stop(); const current = generation.current; setError(''); setBusy(true);
    let url;
    try {
      if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) throw Error('Chọn ảnh JPG, PNG hoặc WebP tối đa 8 MB.');
      url = URL.createObjectURL(file); const picture = new Image(); picture.src = url; await picture.decode();
      const value = await decode(picture, picture.naturalWidth, picture.naturalHeight, 1600);
      if (!alive.current || current !== generation.current) return;
      if (!value) throw Error('Không thấy QR trong ảnh. Chọn ảnh rõ và đầy đủ bốn góc mã.');
      found.current(value);
    } catch (e) { if (alive.current && current === generation.current) setError(e.message); }
    finally { if (url) URL.revokeObjectURL(url); if (alive.current && current === generation.current) setBusy(false); }
  }
  return <Modal title="Quét QR vé chạy" onClose={onClose}>
    <p className="dialog-copy">Đưa mã QR trên vé vào khung. Sau khi đọc mã, kiểm tra người chạy trước khi xác nhận.</p>
    <video className="staff-camera" ref={video} muted playsInline aria-label="Camera quét QR" />
    <p role="status">{busy ? 'Đang chuẩn bị...' : running ? 'Camera đang đọc QR.' : 'Camera đã tắt.'}</p>
    {error && <p role="alert" className="notice notice-error">{error}</p>}
    <div className="staff-actions"><button type="button" className="quiet-button" disabled={busy} onClick={running ? stop : start}>{running ? 'Tắt camera' : 'Mở camera'}</button><button type="button" className="quiet-button" disabled={busy} onClick={() => { facing.current = facing.current === 'environment' ? 'user' : 'environment'; start(); }}>Đổi camera</button></div>
    <label className="staff-upload">Đọc QR từ ảnh<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={readImage} /></label>
    <p className="muted">Ảnh được đọc ngay trên thiết bị, không tải lên máy chủ.</p>
  </Modal>;
}
