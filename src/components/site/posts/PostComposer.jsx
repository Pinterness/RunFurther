'use client';
// Ô viết bài trên bảng tin (P21): đếm ký tự 0/500, nút "Đăng bài" khóa khi rỗng hay đang gửi. Lỗi hiện đúng câu server
// trả (chưa bật hồ sơ, bị khóa, hết 20 bài hôm nay); đăng hỏng thì giữ nguyên chữ đang viết.
import { useRef, useState } from 'react';
import Link from 'next/link';
import { ImagePlus } from 'lucide-react';
import { POST_MAX, createPost } from '../../../lib/postClient';
import { errorText } from './CommentSection';
import ContentImageField from '../ContentImageField';
import { encodeContentImage } from '../../../lib/contentImageClient';

// eventId (P27): đăng vào diễn đàn của giải đó; label: nhãn của ô viết bài.
export default function PostComposer({ onPosted, onExpired, eventId, label = 'Viết bài cho cộng đồng' }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const [image, setImage] = useState(null);
  const length = text.trim().length;
  const inputRef = useRef(null);

  async function submit(event) {
    event.preventDefault();
    if (!length || busy) return;
    setBusy(true); setError(null);
    try {
      const { post } = await createPost(text, eventId, await encodeContentImage(image));
      setText('');
      setImage(null);
      onPosted(post);
    } catch (failure) {
      if (failure.status === 401) { onExpired(); return; }
      setError(failure);
    } finally { setBusy(false); requestAnimationFrame(() => inputRef.current?.focus()); }
  }

  return <form className="post-composer" onSubmit={submit}>
    <label htmlFor={'post-text-' + (eventId || 'feed')}>{label}</label>
    <textarea id={'post-text-' + (eventId || 'feed')} ref={inputRef} aria-describedby={'post-count-' + (eventId || 'feed')} rows={3} maxLength={POST_MAX} placeholder="Hôm nay bạn chạy thế nào? Rủ bạn chạy cùng, hỏi kinh nghiệm…" value={text} onChange={event => { setText(event.target.value); setError(null); }} />
    <details className="post-attachment">
      <summary><ImagePlus size={17} strokeWidth={1.7} aria-hidden="true" /> {image ? "Ảnh đã chọn" : "Đính kèm ảnh"}</summary>
      <ContentImageField file={image} onChange={setImage} disabled={busy} />
    </details>
    <div className="post-composer-bar">
      {/* Bộ đếm không đọc lên mỗi phím gõ; trình đọc màn hình đọc nó qua aria-describedby khi vào ô viết. */}
      <span id={'post-count-' + (eventId || 'feed')} className="post-count">{text.length}/{POST_MAX}</span>
      <button className="button-dark" disabled={!length || busy}>{busy ? 'Đang đăng…' : 'Đăng bài'}</button>
    </div>
    {error && <p className="notice notice-error" role="alert">
      {errorText(error)}
      {error.code === 'POST_PROFILE_REQUIRED' && <> <Link href="/account#community">Bật hồ sơ cộng đồng</Link></>}
    </p>}
  </form>;
}
