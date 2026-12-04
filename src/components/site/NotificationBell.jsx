'use client';

import Link from 'next/link';
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/clientApi';
import { CHAT_EVENT } from '../../lib/chatClient';
import { formatDateTime } from '../../lib/format';

export default function NotificationBell({ userId }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const root = useRef(null), trigger = useRef(null);
  const seen = useRef(new Set());

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let busy = false, refreshAgain = false, refreshTimer;
    async function refresh() {
      if (signal.aborted || document.hidden) return;
      if (busy) { refreshAgain = true; return; }
      busy = true;
      try {
        const { notifications = [] } = await api('/notifications', { signal });
        if (signal.aborted) return;
        const keys = open ? notifications.filter(item => !item.read && !seen.current.has(item.key)).map(item => item.key) : [];
        keys.forEach(key => seen.current.add(key));
        setItems(notifications.map(item => ({ ...item, read: item.read || seen.current.has(item.key) })));
        setLoading(false);
        setError('');
        if (keys.length) {
          try {
            // Finish persisting the visible notifications even if the panel closes or navigation starts.
            await api('/notifications/read', { method: 'POST', body: JSON.stringify({ keys }) });
          } catch {
            keys.forEach(key => seen.current.delete(key));
            if (!signal.aborted) {
              const failed = new Set(keys);
              setItems(list => list.map(item => failed.has(item.key) ? { ...item, read: false } : item));
              setError('Chưa lưu được trạng thái đã đọc.');
            } else window.dispatchEvent(new Event('rf-notifications'));
          }
        }
      } catch (failure) {
        if (!signal.aborted && open) { setError(failure.message); setLoading(false); }
      } finally {
        busy = false;
        if (refreshAgain) { refreshAgain = false; schedule(); }
      }
    }
    function schedule() {
      if (!signal.aborted && !refreshTimer) refreshTimer = setTimeout(() => { refreshTimer = null; refresh(); }, 1000);
    }
    refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('rf-notifications', schedule);
    window.addEventListener(CHAT_EVENT, schedule);
    return () => {
      controller.abort();
      clearInterval(timer);
      clearTimeout(refreshTimer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('rf-notifications', schedule);
      window.removeEventListener(CHAT_EVENT, schedule);
    };
  }, [open, retry, userId]);

  useEffect(() => {
    if (!open) return;
    const close = event => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = event => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  function followNotification(event, href) {
    setOpen(false);
    const destination = new URL(href, window.location.origin);
    if (destination.origin === window.location.origin && destination.pathname === window.location.pathname && destination.hash) {
      event.preventDefault();
      if (window.location.hash !== destination.hash) window.location.hash = destination.hash;
      else window.dispatchEvent(new Event('hashchange'));
    }
  }

  const unread = items.filter(item => !item.read && !seen.current.has(item.key)).length;
  return <div className="notification-control" ref={root}>
    <button type="button" ref={trigger} className="notification-trigger"
      aria-label={'Thông báo' + (unread ? `, ${unread} chưa đọc` : '')}
      aria-expanded={open} aria-controls={open ? 'notification-panel' : undefined} onClick={() => {
        if (!open) { setLoading(!items.length); setError(''); }
        setOpen(!open);
      }}>
      <Bell size={19} strokeWidth={1.6} aria-hidden="true" />
      {unread > 0 && <span className="notification-dot" aria-hidden="true" />}
    </button>
    {open && <section className="notification-panel" id="notification-panel" aria-label="Thông báo của bạn">
      <div className="notification-heading"><h2>Thông báo</h2></div>
      {error && <p role="alert">{error} <button type="button" className="text-action" onClick={() => setRetry(n => n + 1)}>Thử lại</button></p>}
      {loading && !items.length ? <p role="status">Đang tải…</p> : items.length ? <ul>
        {items.map(item => <li key={item.key}>
          <Link href={item.href} onClick={event => followNotification(event, item.href)}>
            <strong>{item.title}</strong><span>{item.detail}</span><small>{formatDateTime(item.at)}</small>
          </Link>
        </li>)}
      </ul> : !error && <p>Bạn chưa có thông báo.</p>}
    </section>}
  </div>;
}
