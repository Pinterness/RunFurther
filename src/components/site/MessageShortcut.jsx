'use client';

import Link from 'next/link';
import { MessageCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CHAT_EVENT, chatMe, notifyChatChanged, unreadCount, useChatSocket } from '../../lib/chatClient';

export default function MessageShortcut({ insideInbox }) {
  const [unread, setUnread] = useState(0);
  const [realtime, setRealtime] = useState(false);
  useChatSocket({
    enabled: realtime && !insideInbox,
    onConnect: notifyChatChanged, onSignal: notifyChatChanged,
    onServerClose: () => setRealtime(false), onLoggedOut: () => setRealtime(false),
  });

  useEffect(() => {
    let disposed = false, timer, latest = 0;
    async function refresh() {
      if (document.hidden) return;
      const request = ++latest;
      try {
        const data = await unreadCount();
        if (!disposed && request === latest) setUnread(data.count);
      } catch { /* The link still opens the inbox. */ }
    }
    const schedule = () => { if (!timer) timer = setTimeout(() => { timer = null; refresh(); }, 1000); };
    refresh();
    const interval = setInterval(refresh, 30000);
    window.addEventListener(CHAT_EVENT, schedule);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener(CHAT_EVENT, schedule);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  useEffect(() => {
    if (insideInbox) return;
    let disposed = false;
    chatMe().then(data => {
      if (!disposed) setRealtime(data.realtime === true && data.consent && !data.locked && data.eligible);
    }).catch(() => {});
    return () => { disposed = true; };
  }, [insideInbox]);

  return <Link href="/messages" className="header-messages"
    aria-current={insideInbox ? 'page' : undefined}
    aria-label={unread ? `Tin nhắn, ${unread} cuộc chưa đọc` : 'Tin nhắn'}>
    <MessageCircle size={19} strokeWidth={1.6} aria-hidden="true" />
    <span className="header-message-label">Tin nhắn</span>
    {unread > 0 && <span className="header-message-count" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
  </Link>;
}
