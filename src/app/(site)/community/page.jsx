'use client';
// /community (spec 4.6, P21): hai tab "Bảng tin" (mặc định, bài đăng cộng đồng) và "Người chạy" (lưới hồ sơ mới nhất, tìm
// được theo tên). Tab đang mở giữ trên đường dẫn (?tab=nguoi-chay) để gửi link hay tải lại vẫn đúng tab. Chỉ cho thành
// viên đã đăng nhập; client component vì cần token.
import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, ArrowUpRight, CalendarDays, MessageCircle, Newspaper, Search, UserRound, UsersRound, Bookmark } from 'lucide-react';
import RunnerAvatar from '../../../components/site/RunnerAvatar';
import ContactButton from '../../../components/site/chat/ContactButton';
import { api } from '../../../lib/clientApi';
import { loginHref, memberSinceLabel } from '../../../lib/communityClient';
import PostFeed from '../../../components/site/posts/PostFeed';
import PostComposer from '../../../components/site/posts/PostComposer';
import { handleTabKeys } from '../../../lib/tabKeys';
import '../../../components/site/community.css';
import '../../../components/site/community-home.css';
import '../../../components/site/chat/chat.css';

const QUERY_MAX = 60;

function PeopleDirectory() {
  const router = useRouter();
  const [profiles, setProfiles] = useState([]), [page, setPage] = useState(0), [hasMore, setHasMore] = useState(false);
  const [query, setQuery] = useState(''), [draft, setDraft] = useState('');
  const [myHandle, setMyHandle] = useState(undefined);
  const [loading, setLoading] = useState(true), [error, setError] = useState('');
  // Mỗi lần tải có một số thứ tự; phản hồi của lần tải cũ (ví dụ lần tìm trước) về muộn thì bỏ qua. Rời trang cũng
  // tăng số này, để một lỗi 401 về muộn không kéo người dùng đang ở trang khác sang trang đăng nhập.
  const latest = useRef(0);
  const searchRequest = useRef(null);
  // Lần tải gần nhất, để "Thử lại" gửi lại đúng trang và từ khóa vừa hỏng.
  const lastAttempt = useRef({ next: 1, q: '' });

  async function load(next, q) {
    const id = ++latest.current;
    searchRequest.current?.abort();
    const request = new AbortController();
    searchRequest.current = request;
    lastAttempt.current = { next, q };
    setLoading(true); setError('');
    try {
      const data = await api('/community/profiles?page=' + next + (q ? '&q=' + encodeURIComponent(q) : ''), { signal: request.signal });
      if (id !== latest.current) return;
      // Hồ sơ mới bật giữa hai lần tải làm danh sách dịch xuống, nên bỏ hồ sơ đã có để không hiện trùng.
      setProfiles(current => (next === 1 ? data.profiles : [...current, ...data.profiles.filter(item => !current.some(shown => shown.handle === item.handle))]));
      setPage(next); setHasMore(data.hasMore); setQuery(q);
    } catch (failure) {
      if (id !== latest.current) return;
      if (failure.status === 401) router.replace(loginHref('/community?tab=nguoi-chay'));
      else setError(failure.message);
    } finally { if (id === latest.current) setLoading(false); }
  }
  useEffect(() => {
    if (!localStorage.getItem('rf_token')) { router.replace(loginHref('/community?tab=nguoi-chay')); return; }
    let active = true;
    load(1, '');
    api('/community/me').then(data => {
      if (active) setMyHandle(data.profile?.handle ?? null);
    }).catch(() => {});
    return () => { active = false; latest.current += 1; searchRequest.current?.abort(); };
  }, []);
  function showAll() { setDraft(''); load(1, ''); }

  let content;
  if (loading && !profiles.length) content = <div className="runner-empty" role="status">Đang tải hồ sơ cộng đồng...</div>;
  else if (!profiles.length && !error && query) content = <div className="runner-empty">
    <h2>Không tìm thấy người chạy nào khớp “{query}”</h2>
    <p>Thử gõ ít chữ hơn, ví dụ chỉ tên. Gõ có dấu hay không dấu đều được.</p>
  </div>;
  else if (!profiles.length && !error) content = <div className="runner-empty">
    <h2>Chưa có ai bật hồ sơ cộng đồng</h2>
    <p>Bật hồ sơ để những người chạy khác tìm thấy bạn. Bạn chọn thông tin nào được hiện và tắt lúc nào cũng được.</p>
    <Link className="button-dark" href="/account#community">Bật hồ sơ của bạn</Link>
  </div>;
  else content = <ul className="community-grid">
    {profiles.map(profile => <li key={profile.handle} className="community-person-card">
      <Link className="community-card" href={'/community/' + profile.handle}>
        <RunnerAvatar name={profile.displayName} theme={profile.avatarTheme} src={profile.avatarUrl} />
        <span className="community-card-name">{profile.displayName}</span>
        <span className="community-card-handle">@{profile.handle}</span>
        <ArrowUpRight className="community-card-arrow" size={16} strokeWidth={1.7} aria-hidden="true" />
        {profile.bio && <span className="community-card-bio">{profile.bio}</span>}
        <small>Tham gia từ {memberSinceLabel(profile.memberSince)}</small>
      </Link>
      {myHandle !== undefined && profile.handle !== myHandle && <div className="community-person-contact">
        <ContactButton target={{ handle: profile.handle }} name={profile.displayName} returnTo="/community?tab=nguoi-chay" className="text-action community-quick-message" />
      </div>}
    </li>)}
  </ul>;

  return <>
    <form className="community-search" role="search" onSubmit={event => { event.preventDefault(); load(1, draft.trim()); }}>
      <label htmlFor="community-q">Tìm theo tên</label>
      <input id="community-q" type="search" maxLength={QUERY_MAX} placeholder="Ví dụ: Nguyễn Văn An" value={draft} onChange={event => setDraft(event.target.value)} />
      <button className="button-dark">Tìm</button>
      {query && <button type="button" className="text-action" onClick={showAll}>Xem tất cả</button>}
    </form>
    {error && <div role="alert" className="notice notice-error">{error} <button type="button" className="text-action" onClick={() => load(lastAttempt.current.next, lastAttempt.current.q)}>Thử lại</button></div>}
    {content}
    {hasMore && <div className="community-more"><button type="button" className="quiet-button" onClick={() => load(page + 1, query)} disabled={loading}>{loading ? 'Đang tải...' : 'Xem thêm'}</button></div>}
  </>;
}

const TABS = [['feed', 'Bảng tin', Newspaper], ['following', 'Đang theo dõi', Bookmark], ['people', 'Người chạy', UsersRound]];
// Tab nào giữ trên đường dẫn bằng ?tab= nào (tab mặc định Bảng tin không cần).
const TAB_QUERY = { people: 'nguoi-chay', following: 'dang-theo-doi' };

// Tab Bảng tin: ô viết bài khi đã bật hồ sơ cộng đồng; chưa bật thì lời mời bật hồ sơ, chưa đủ 16 tuổi thì câu giải thích
// về tuổi. Hỏi hồ sơ lỗi (ví dụ Render đang thức dậy) thì báo lỗi kèm "Thử lại", không coi là chưa bật hồ sơ.
function Feed({ onExpired }) {
  const [me, setMe] = useState(null), [error, setError] = useState('');
  const live = useRef(true);
  async function loadMe() {
    setError('');
    try {
      const data = await api('/community/me');
      if (live.current) setMe({ hasProfile: Boolean(data.profile), eligible: data.eligible !== false });
    } catch (failure) {
      if (!live.current) return;
      if (failure.status === 401) onExpired(); else setError(failure.message);
    }
  }
  useEffect(() => { live.current = true; loadMe(); return () => { live.current = false; }; }, []);
  const composer = added => {
    if (error) return <div role="alert" className="notice notice-error">{error} <button type="button" className="text-action" onClick={loadMe}>Thử lại</button></div>;
    if (!me) return null;
    if (!me.hasProfile && !me.eligible) return <p className="post-invite">Bạn cần đủ 16 tuổi và có ngày sinh trong hồ sơ người chạy để viết bài, bình luận, thích bài và theo dõi người chạy khác.</p>;
    if (!me.hasProfile) return <p className="post-invite">Bạn cần bật hồ sơ cộng đồng để viết bài, bình luận, thích bài và theo dõi người chạy khác. <Link href="/account#community">Bật hồ sơ cộng đồng</Link></p>;
    return <PostComposer onPosted={added} onExpired={onExpired} />;
  };
  return <PostFeed composer={composer} onExpired={onExpired} />;
}

export default function CommunityPage() {
  return <Suspense fallback={<p className="runner-shell" role="status">Đang tải cộng đồng…</p>}><CommunityHome /></Suspense>;
}

function CommunityHome() {
  const router = useRouter();
  const query = useSearchParams().get('tab');
  const [ready, setReady] = useState(false);
  // Hết phiên thì đăng nhập xong quay lại đúng tab đang mở.
  const expired = () => router.replace(loginHref(window.location.pathname + window.location.search));
  useEffect(() => {
    if (!localStorage.getItem('rf_token')) { expired(); return; }
    setReady(true);
  }, []);
  const tab = ready ? Object.keys(TAB_QUERY).find(key => TAB_QUERY[key] === query) ?? 'feed' : null;
  function choose(next) {
    if (!ready) return;
    window.history.replaceState(null, '', TAB_QUERY[next] ? '/community?tab=' + TAB_QUERY[next] : '/community');
  }
  function findPeople() {
    choose('people');
    document.getElementById('community-tab-people')?.focus();
  }

  return <div className="runner-shell community-shell">
    <header className="community-banner">
      <div className="community-banner-copy">
        <p className="community-banner-kicker">Cộng đồng RunFurther</p>
        <h1>Chạy cùng nhau</h1>
        <p>Tìm bạn chạy, rủ nhau tập và chia sẻ chuyện đường đua.</p>
        <button type="button" className="button-dark community-find" onClick={findPeople} disabled={!ready}>
          <Search size={17} strokeWidth={1.7} aria-hidden="true" /> Tìm người chạy
        </button>
      </div>
      <picture className="community-banner-art">
        <source media="(max-width: 760px)" srcSet="/assets/landing/runner-mountain-v1-mobile.webp" />
        <img src="/assets/landing/runner-mountain-v1.webp" width="1024" height="1536" alt="" />
      </picture>
    </header>
    <div className="community-switch" role="tablist" aria-label="Nội dung cộng đồng"
      onKeyDown={event => handleTabKeys(event, TABS.map(([key]) => key), tab, choose)}>
      {TABS.map(([key, label, Icon]) => <button key={key} id={'community-tab-' + key} data-tab={key} type="button" role="tab"
        className="community-tab" aria-selected={tab === key} tabIndex={tab === key ? 0 : -1}
        aria-controls={tab ? 'community-panel' : undefined} onClick={() => choose(key)}>
        <Icon size={17} strokeWidth={1.7} aria-hidden="true" /> {label}
      </button>)}
    </div>
    {tab && <div className="community-workspace" data-view={tab}>
      <div id="community-panel" className="community-panel" role="tabpanel" aria-labelledby={'community-tab-' + tab}>
        {tab === 'feed' && <Feed onExpired={expired} />}
        {tab === 'following' && <PostFeed following onExpired={expired} emptyText="Bạn chưa theo dõi ai, hoặc người bạn theo dõi chưa đăng bài. Chọn Người chạy để tìm người muốn theo dõi." />}
        {tab === 'people' && <PeopleDirectory />}
      </div>
      <aside className="community-rail">
        <nav className="community-quick-links" aria-label="Lối tắt cộng đồng">
          <h2>Lối tắt</h2>
          <Link href="/messages"><MessageCircle size={18} strokeWidth={1.7} aria-hidden="true" /> Tin nhắn <ArrowRight size={16} strokeWidth={1.7} aria-hidden="true" /></Link>
          <Link href="/account#community"><UserRound size={18} strokeWidth={1.7} aria-hidden="true" /> Hồ sơ cộng đồng <ArrowRight size={16} strokeWidth={1.7} aria-hidden="true" /></Link>
          <Link href="/events"><CalendarDays size={18} strokeWidth={1.7} aria-hidden="true" /> Lịch giải <ArrowRight size={16} strokeWidth={1.7} aria-hidden="true" /></Link>
        </nav>
      </aside>
    </div>}
  </div>;
}
