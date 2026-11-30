'use client';
// Nút Theo dõi trên trang hồ sơ cộng đồng (P27) kèm số người theo dõi. Hồ sơ của chính mình chỉ hiện số, không có nút.
// Nút dùng aria-pressed để trình đọc màn hình đọc được trạng thái "đang theo dõi".
import { useEffect, useState } from 'react';
import { follow, followState, unfollow } from '../../../lib/postClient';
import './posts.css';

export default function FollowButton({ handle, mine, onExpired }) {
  const [state, setState] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const fail = failure => { if (failure.status === 401) onExpired(); else setError(failure.message); };

  useEffect(() => {
    let live = true;
    followState(handle).then(data => { if (live) setState(data); }).catch(failure => { if (live) fail(failure); });
    return () => { live = false; };
  }, [handle]);

  async function toggle() {
    setBusy(true); setError('');
    try { setState(await (state.following ? unfollow(handle) : follow(handle))); }
    catch (failure) { fail(failure); }
    finally { setBusy(false); }
  }

  if (!state) return error ? <p className="chat-error" role="alert">{error}</p> : null;
  return <div className="post-follow">
    {!mine && <button type="button" className={state.following ? 'quiet-button' : 'button-dark'} aria-pressed={state.following} disabled={busy} onClick={toggle}>
      {state.following ? 'Đang theo dõi' : 'Theo dõi'}
    </button>}
    <span className="post-follow-count">{state.followers} người theo dõi · đang theo dõi {state.followingCount}</span>
    {error && <p className="chat-error" role="alert">{error}</p>}
  </div>;
}
