'use client';
// Ô viết bài trên bảng tin (P21): đếm ký tự 0/500, nút "Đăng bài" khóa khi rỗng hay đang gửi. Lỗi hiện đúng câu server
// trả (chưa bật hồ sơ, bị khóa, hết 20 bài hôm nay); đăng hỏng thì giữ nguyên chữ đang viết.
import { useState } from 'react';
import Link from 'next/link';
import { POST_MAX, createPost } from '../../../lib/postClient';

// eventId (P27): đăng vào diễn đàn của giải đó; label: nhãn của ô viết bài.
export default function PostComposer({ onPosted, onExpired, eventId, label = 'Viết bài cho cộng đồng' }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(null);
  const length = text.trim().length;

  async function submit(event) {
    event.preventDefault();
    if (!length || busy) return;
    setBusy(true); setError(null);
    try {
      const { post } = await createPost(text, eventId);
      setText('');
      onPosted(post);
    } catch (failure) {
      if (failure.status === 401) { onExpired(); return; }
      setError(failure);
    } finally { setBusy(false); }
  }

  return <form className="post-composer" onSubmit={submit}>
    <label htmlFor={'post-text-' + (eventId || 'feed')}>{label}</label>
    <textarea id={'post-text-' + (eventId || 'feed')} rows={3} maxLength={POST_MAX} placeholder="Hôm nay bạn chạy thế nào? Rủ bạn chạy cùng, hỏi kinh nghiệm…" value={text} onChange={event => setText(event.target.value)} />
    <div className="post-composer-bar">
      <span className="post-count" aria-live="polite">{text.length}/{POST_MAX}</span>
      <button className="button-dark" disabled={!length || busy}>{busy ? 'Đang đăng…' : 'Đăng bài'}</button>
    </div>
    {error && <p className="notice notice-error" role="alert">
      {error.message}
      {error.code === 'POST_PROFILE_REQUIRED' && <> <Link href="/account#community">Bật hồ sơ cộng đồng</Link></>}
    </p>}
  </form>;
}
