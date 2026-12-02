'use client';
// /community/<handle> (spec 4.6): hồ sơ cộng đồng thật, thay cho trang dữ liệu giả cũ. Client component vì API cần token;
// Next 16 truyền params dạng Promise nên đọc bằng use(params). Mọi chữ đều hiện qua JSX nên HTML trong họ tên hay lời
// giới thiệu chỉ là chữ.
import { use, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import RunnerAvatar from '../../../../components/site/RunnerAvatar';
import { api } from '../../../../lib/clientApi';
import InviteComposer from '../../../../components/site/chat/InviteComposer';
import { chatMe } from '../../../../lib/chatClient';
import { bestTimeEntries, loginHref, memberSinceLabel } from '../../../../lib/communityClient';
import PostFeed from '../../../../components/site/posts/PostFeed';
import FollowButton from '../../../../components/site/posts/FollowButton';
import '../../../../components/site/community.css';

export default function CommunityProfilePage({ params }) {
  const { handle } = use(params);
  const router = useRouter();
  const [profile, setProfile] = useState(null), [state, setState] = useState('loading'), [error, setError] = useState('');
  // Nút "Nhắn tin" (P13.3): hiện khi API báo canMessage. Không nhắn được thì không nói lý do của người kia (spec T9);
  // chỉ nhắc khi lý do là của chính người xem (chưa bật nhắn tin).
  const [composing, setComposing] = useState(false), [myChat, setMyChat] = useState(null);
  // Handle của chính người xem (P27), để hồ sơ của mình không có nút Theo dõi.
  const [myHandle, setMyHandle] = useState(undefined);
  // Đổi handle hay rời trang thì phản hồi của lần tải cũ bị bỏ qua (kể cả lỗi 401 về muộn).
  const latest = useRef(0);

  async function load() {
    const id = ++latest.current;
    setState('loading'); setError('');
    try {
      const data = await api('/community/profiles/' + encodeURIComponent(handle));
      if (id !== latest.current) return;
      setProfile(data); setState('ready');
      document.title = `${data.displayName} (@${data.handle}) | Cộng đồng RunFurther`;
    } catch (failure) {
      if (id !== latest.current) return;
      if (failure.status === 401) { router.replace(loginHref('/community/' + handle)); return; }
      if (failure.status === 404) { setState('missing'); return; }
      setError(failure.message); setState('error');
    }
  }
  useEffect(() => {
    if (!localStorage.getItem('rf_token')) { router.replace(loginHref('/community/' + handle)); return; }
    load();
    chatMe().then(setMyChat).catch(() => {});
    api('/community/me').then(data => setMyHandle(data.profile?.handle ?? null)).catch(() => setMyHandle(null));
    setComposing(false);
    return () => { latest.current += 1; };
  }, [handle]);

  let content;
  if (state === 'loading') content = <div className="runner-empty" role="status">Đang tải hồ sơ...</div>;
  else if (state === 'missing') content = <div className="runner-empty">
    <h1 className="community-missing">Không tìm thấy hồ sơ</h1>
    <p>Hồ sơ này không tồn tại hoặc đang ẩn.</p>
    <Link className="button-dark" href="/community">Về trang cộng đồng</Link>
  </div>;
  else if (state === 'error') content = <div role="alert" className="notice notice-error">{error} <button type="button" className="text-action" onClick={load}>Thử lại</button></div>;
  else content = <>
    <section className="runner-cover community-cover">
      <RunnerAvatar large name={profile.displayName} theme={profile.avatarTheme} src={profile.avatarUrl} />
      <div className="runner-identity">
        <p className="section-index">Người chạy RunFurther</p>
        <h1 className="community-name">{profile.displayName}</h1>
        <p className="community-handle">@{profile.handle}</p>
        <small>Tham gia từ {memberSinceLabel(profile.memberSince)}</small>
      </div>
    </section>
    {myHandle !== undefined && <FollowButton handle={profile.handle} mine={myHandle === profile.handle} onExpired={() => router.replace(loginHref('/community/' + handle))} />}
    <div className="community-message">
      {profile.canMessage && !composing && <button type="button" className="button-primary" onClick={() => setComposing(true)}>Nhắn tin</button>}
      {profile.canMessage && composing && <InviteComposer handle={profile.handle} name={profile.displayName} onCancel={() => setComposing(false)} />}
      {!profile.canMessage && myChat?.eligible && !myChat.consent && <p className="community-message-hint">Muốn nhắn tin với người chạy khác, bạn bật “Cho phép nhắn tin” trong <Link href="/account#community">tab Cộng đồng</Link>.</p>}
    </div>
    {profile.results && <section className="runner-metrics community-results" aria-label="Thành tích">
      <div><span>{profile.results.completedRaces}</span><small>Giải đã hoàn thành</small></div>
      <div><span>{profile.results.totalKm.toLocaleString('vi-VN')}<em> km</em></span><small>Quãng đường hoàn thành</small></div>
      {bestTimeEntries(profile.results.bestTimes).map(([key, time]) => <div key={key}><span>{time}</span><small>Tốt nhất {key}</small></div>)}
    </section>}
    <dl className="community-details">
      <div><dt>Giới thiệu</dt><dd>{profile.bio || 'Người chạy này chưa viết lời giới thiệu.'}</dd></div>
      {profile.club && <div><dt>Câu lạc bộ</dt><dd>{profile.club}</dd></div>}
    </dl>
    <section className="post-section" aria-labelledby="profile-posts-title">
      <h2 id="profile-posts-title">Bài viết</h2>
      <PostFeed handle={profile.handle} onExpired={() => router.replace(loginHref('/community/' + handle))} emptyText="Người chạy này chưa đăng bài nào." />
    </section>
  </>;

  return <div className="runner-shell community-shell">
    <Link className="text-action community-back" href="/community">Về Cộng đồng</Link>
    {content}
  </div>;
}
