'use client';
// Nút Theo dõi trên trang hồ sơ cộng đồng (P27) kèm số người theo dõi. Hồ sơ của chính mình chỉ hiện số, không có nút.
// Nhãn nút tự nói trạng thái ("Theo dõi" / "Đang theo dõi") nên không dùng thêm aria-pressed (soát chuyên gia 30-11).
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { follow, followState, unfollow } from '../../../lib/postClient';
import './posts.css';

export default function FollowButton({ handle, mine, onExpired }) {
  const [state, setState] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const fail = failure => {
    if (failure.status === 401) onExpired();
    else setError(failure.code === 'POST_PROFILE_REQUIRED' ? 'PROFILE' : failure.message);
  };
  const errorText = error === 'PROFILE'
    ? <>Bạn cần bật hồ sơ cộng đồng để theo dõi người chạy khác. <Link href="/account#community">Bật hồ sơ cộng đồng</Link></>
    : error;

  const live = useRef(true);
  function load() {
    setError('');
    followState(handle).then(data => { if (live.current) setState(data); }).catch(failure => { if (live.current) fail(failure); });
  }
  useEffect(() => { live.current = true; load(); return () => { live.current = false; }; }, [handle]);

  async function toggle() {
    setBusy(true); setError('');
    try {
      const result = await (state.following ? unfollow(handle) : follow(handle));
      // Bỏ theo dõi hồ sơ không còn xem được thì server chỉ trả { following: false }: tự trừ số đang hiện.
      setState(current => (result.followers === undefined ? { ...current, following: false, followers: Math.max(0, current.followers - 1) } : result));
    }
    catch (failure) { fail(failure); }
    finally { setBusy(false); }
  }

  if (!state) return error ? <p className="chat-error" role="alert">{errorText} <button type="button" className="text-action" onClick={load}>Thử lại</button></p> : null;
  return <div className="post-follow">
    {!mine && <button type="button" className={state.following ? 'quiet-button' : 'button-dark'} disabled={busy} onClick={toggle}>
      {state.following ? 'Đang theo dõi' : 'Theo dõi'}
    </button>}
    <span className="post-follow-count">{state.followers} người theo dõi · đang theo dõi {state.followingCount}</span>
    {error && <p className="chat-error" role="alert">{errorText}</p>}
  </div>;
}
