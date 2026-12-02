'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { CONTENT_IMAGE_BYTES, CONTENT_IMAGE_TYPES } from '../../lib/contentImageClient';
import './content-image.css';

export default function ContentImageField({ file, onChange, disabled, label = 'Ảnh đính kèm' }) {
  const input = useRef(null);
  const id = useId();
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function choose(event) {
    const picked = event.target.files?.[0];
    event.target.value = ''; // Allow choosing the same file again after removing it.
    if (!picked) return;
    if (!CONTENT_IMAGE_TYPES.includes(picked.type) || picked.size > CONTENT_IMAGE_BYTES) {
      setError('Chọn ảnh JPG, PNG hoặc WebP tối đa 2 MB.');
      return;
    }
    setError('');
    onChange(picked);
  }

  return <div className="content-image-field">
    <label htmlFor={id}>{label}</label>
    <input ref={input} id={id} type="file" accept={CONTENT_IMAGE_TYPES.join(',')} onChange={choose} disabled={disabled} aria-describedby={id + '-help'} />
    <small id={id + '-help'}>Không bắt buộc · JPG, PNG hoặc WebP · Tối đa 2 MB</small>
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    {file && <div className="content-image-preview">
      {preview && <img src={preview} alt="Xem trước ảnh đã chọn" />}
      <button type="button" className="text-action" disabled={disabled} onClick={() => {
        onChange(null);
        setError('');
        input.current?.focus();
      }}>Bỏ ảnh</button>
    </div>}
  </div>;
}
