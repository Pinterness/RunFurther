'use client';
// /messages (spec 4.3, plan Task 13.2): danh sách cuộc trò chuyện (Trò chuyện / Lời mời) và khung chat của cuộc đang mở.
// Client component vì cần token. Danh sách tự làm mới 30 giây một lần khi tab đang hiện; khung chat tự hỏi tin mới
// 5 giây một lần (ChatThread). Sửa theo phản biện 26-11: bỏ phản hồi danh sách cũ, mở liên kết ?c= qua API, giữ focus.
// P14: khi công tắc realtime bật, trang nối Socket.IO; đang nối thì tắt cả hai nhịp polling, nhận tín hiệu thì làm mới
// danh sách và lấy tin của khung đang mở. Mất socket thì polling tự chạy lại.
import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import ConversationList from '../../../components/site/chat/ConversationList';
import ChatThread from '../../../components/site/chat/ChatThread';
import * as chat from '../../../lib/chatClient';
import { loginHref } from '../../../lib/communityClient';
import '../../../components/site/chat/chat.css';

const LIST_POLL_MS = 30000;
const emptyList = () => ({ items: [], hasMore: false, loading: true, error: '' });

export default function MessagesPage() {
  return <Suspense fallback={<p className="chat-shell" role="status">Đang mở hộp thư…</p>}><Inbox /></Suspense>;
}

function Inbox() {
  const router = useRouter();
  const wanted = useSearchParams().get('c');
  const [box, setBox] = useState('chats');
  const [lists, setLists] = useState({ chats: emptyList(), invites: emptyList() });
  const [selected, setSelected] = useState(null);
  const [openedByUser, setOpenedByUser] = useState(false);
  const [composeId, setComposeId] = useState(null);
  const [notice, setNotice] = useState('');
  const [accepting, setAccepting] = useState(null);
  const [acceptError, setAcceptError] = useState('');
  const [me, setMe] = useState(null);
  // Công tắc realtime theo server (GET /chat/me và mỗi lần tải danh sách), và số lần cần lấy bù của khung đang mở.
  const [realtime, setRealtime] = useState(false);
  // key tăng mỗi lần khung đang mở cần lấy bù; seq là số thứ tự tín hiệu báo (null khi vừa nối, chưa biết lỡ tới đâu).
  const [sync, setSync] = useState({ key: 0, seq: null });
  const alive = useRef(true);
  const selectedRef = useRef(null);
  selectedRef.current = selected;
  // Số thứ tự request của từng hộp: phản hồi của lần tải cũ về muộn (ví dụ lượt làm mới 30 giây chạy trước lúc bấm
  // "Chấp nhận") thì bỏ qua, không ghi đè dữ liệu mới.
  const latest = useRef({ chats: 0, invites: 0 });
  const itemsRef = useRef({ chats: [], invites: [] });

  function expired() {
    alive.current = false;
    router.replace(loginHref(window.location.pathname + window.location.search));
  }

  async function load(which, reset = true) {
    const ticket = ++latest.current[which];
    setLists(current => ({ ...current, [which]: { ...current[which], loading: true, error: '' } }));
    try {
      const items = itemsRef.current[which];
      const data = await chat.listConversations(which, reset || !items.length ? undefined : items[items.length - 1]);
      if (!alive.current || ticket !== latest.current[which]) return;
      if (typeof data.realtime === 'boolean') setRealtime(data.realtime);
      const merged = reset ? data.conversations : [...items, ...data.conversations.filter(item => !items.some(shown => shown.id === item.id))];
      itemsRef.current[which] = merged;
      setLists(current => ({ ...current, [which]: { items: merged, hasMore: data.hasMore, loading: false, error: '' } }));
      // Giữ cuộc đang mở khớp với dữ liệu mới (unread, tin cuối).
      setSelected(current => (current ? data.conversations.find(item => item.id === current.id) ?? current : current));
    } catch (error) {
      if (!alive.current || ticket !== latest.current[which]) return;
      if (error.status === 401) expired();
      else setLists(current => ({ ...current, [which]: { ...current[which], loading: false, error: error.message } }));
    }
  }
  const refresh = () => { load('chats'); load('invites'); };
  // Gom các tín hiệu tới dồn thành một lần tải danh sách mỗi 1,5 giây, để mỗi tin không tốn thêm hai request (giới hạn
  // 120 request/phút của chat tính chung mọi tab). Chỉ tín hiệu seq 1 (lời mời mới) mới cần tải hộp Lời mời.
  const refreshTimer = useRef(null), refreshInvites = useRef(false);
  function refreshSoon(withInvites) {
    refreshInvites.current ||= withInvites;
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      if (!alive.current) return;
      load('chats');
      if (refreshInvites.current) load('invites');
      refreshInvites.current = false;
    }, 1500);
  }
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  const live = chat.useChatSocket({
    enabled: realtime,
    onConnect: () => { refresh(); setSync(current => ({ key: current.key + 1, seq: null })); },
    // Server chủ động ngắt: coi như realtime tắt tới lần tải danh sách kế tiếp (30 giây), lúc đó server cho biết công
    // tắc đang bật hay tắt.
    onServerClose: () => setRealtime(false),
    onSignal: ({ conversationId, seq }) => {
      refreshSoon(seq === 1);
      chat.notifyChatChanged();
      if (selectedRef.current?.id === conversationId) setSync(current => ({ key: current.key + 1, seq }));
    },
    onLoggedOut: expired,
  });
  const liveRef = useRef(false);
  liveRef.current = live;

  useEffect(() => {
    if (!localStorage.getItem('rf_token')) { router.replace(loginHref(window.location.pathname + window.location.search)); return undefined; }
    alive.current = true;
    chat.chatMe().then(data => { if (alive.current) { setMe(data); setRealtime(data.realtime === true); } }).catch(error => { if (error.status === 401) expired(); });
    refresh();
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && !liveRef.current) refresh(); }, LIST_POLL_MS);
    return () => { alive.current = false; clearInterval(timer); };
  }, []);

  // React to links to another thread while this page is already mounted.
  useEffect(() => {
    if (!wanted) { setSelected(null); return; }
    if (!localStorage.getItem('rf_token') || selectedRef.current?.id === wanted) return;
    let active = true;
    setNotice('');
    setSelected(null);
    chat.getConversation(wanted).then(({ conversation }) => {
      if (!active || !alive.current) return;
      setOpenedByUser(true);
      setSelected(conversation);
      if (conversation.status === 'REQUEST' && !conversation.isRequester) setBox('invites');
    }).catch(error => {
      if (!active || !alive.current) return;
      if (error.status === 401) expired();
      else {
        setNotice(error.status === 404 ? 'Không tìm thấy cuộc trò chuyện này.' : 'Chưa mở được cuộc trò chuyện. Vui lòng thử lại.');
        window.history.replaceState(null, '', '/messages');
      }
    });
    return () => { active = false; };
  }, [wanted]);

  async function acceptFromList(conversation) {
    if (accepting) return;
    setAccepting(conversation.id);
    setAcceptError('');
    try {
      const result = await chat.accept(conversation.id);
      if (!alive.current) return;
      setBox('chats');
      open(result.conversation, true);
      chat.notifyChatChanged();
      refresh();
    } catch (error) {
      if (!alive.current) return;
      if (error.status === 401) expired();
      else setAcceptError(error.message);
    } finally { if (alive.current) setAccepting(null); }
  }

  function open(conversation, startReply = false) {
    setNotice('');
    setComposeId(startReply ? conversation.id : null);
    setOpenedByUser(true);
    setSelected(conversation);
    window.history.replaceState(null, '', '/messages?c=' + encodeURIComponent(conversation.id));
  }
  // Quay lại danh sách: focus về đúng dòng vừa mở (hoặc tab đang chọn nếu dòng đó đã rời hộp).
  function back(returnTo = selected?.id) {
    setSelected(null);
    window.history.replaceState(null, '', '/messages');
    requestAnimationFrame(() => {
      const row = returnTo && document.querySelector(`.chat-row[data-id="${CSS.escape(returnTo)}"]`);
      (row || document.getElementById('chat-tab-' + box))?.focus();
    });
  }
  // Sau khi chấp nhận, từ chối hay chặn: cập nhật cuộc đang mở rồi tải lại hai hộp.
  function changed(updated) {
    if (!updated || updated.status === 'DECLINED') back(null);
    else { setSelected(updated); if (updated.status === 'ACTIVE') setBox('chats'); }
    refresh();
  }

  let gate = null;
  if (me && !me.eligible) gate = <p className="notice">Bạn cần đủ 16 tuổi và có ngày sinh trong <Link href="/account">Hồ sơ người chạy</Link> để nhắn tin. Bạn vẫn đọc được các cuộc trò chuyện đã có.</p>;
  else if (me?.locked) gate = <p className="notice notice-error">Quyền nhắn tin của bạn đang bị khóa. Bạn vẫn đọc được các cuộc trò chuyện đã có.</p>;
  else if (me && !me.consent) gate = <p className="notice">Bạn cần bật “Cho phép nhắn tin” trong <Link href="/messages/settings">Cài đặt tin nhắn</Link> trước khi gửi tin.</p>;

  return <div className="chat-shell">
    <div className="runner-page-heading chat-heading">
      <h1>Tin nhắn</h1>
      <div className="chat-heading-actions">
        <Link className="text-action" href="/community?tab=nguoi-chay">Tìm người chạy</Link>
        <Link className="text-action" href="/messages/settings">Cài đặt tin nhắn</Link>
      </div>
    </div>
    {gate}
    {notice && <p className="notice notice-error" role="alert">{notice}</p>}
    <div className={'chat-layout' + (selected ? ' has-open' : '')}>
      <ConversationList box={box} onBox={setBox} lists={lists} selectedId={selected?.id} onOpen={open}
        onMore={(which, reset) => load(which, Boolean(reset))} onAccept={acceptFromList} accepting={accepting} acceptError={acceptError} canAccept={Boolean(me?.eligible && me.consent && !me.locked)} />
      {selected
        ? <ChatThread key={selected.id} conversation={selected} live={live} syncKey={sync.key} syncSeq={sync.seq} onChanged={changed} onBack={() => back()} onExpired={expired} focusOnOpen={openedByUser} focusComposer={composeId === selected.id} />
        : <section className="chat-panel chat-thread" aria-label="Khung trò chuyện"><div className="chat-empty-thread"><p>Chọn một cuộc trò chuyện để xem tin nhắn.</p></div></section>}
    </div>
  </div>;
}
