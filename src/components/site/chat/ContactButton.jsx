'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import InviteComposer from './InviteComposer';
import { loginHref } from '../../../lib/communityClient';
import { conversationHref, openChatTarget } from '../../../lib/chatClient';

export default function ContactButton({ target, name, returnTo, label = 'Nhắn tin', className = 'button-primary' }) {
  const router = useRouter();
  const button = useRef(null);
  const [busy, setBusy] = useState(false);
  const [composing, setComposing] = useState(false);
  const [error, setError] = useState(null);

  async function open() {
    if (!localStorage.getItem('rf_token')) { router.push(loginHref(returnTo)); return; }
    setBusy(true);
    setError(null);
    try {
      const { conversationId } = await openChatTarget(target);
      if (conversationId) router.push(conversationHref(conversationId));
      else setComposing(true);
    } catch (failure) {
      if (failure.status === 401) router.replace(loginHref(returnTo));
      else setError(failure);
    } finally { setBusy(false); }
  }

  return composing
    ? <InviteComposer target={target} name={name} returnTo={returnTo} onCancel={() => {
      setComposing(false);
      requestAnimationFrame(() => button.current?.focus());
    }} />
    : <div>
        <button type="button" ref={button} className={className} onClick={open} disabled={busy}>
          {busy ? 'Đang mở…' : label}
        </button>
        {error && <p className="chat-error" role="alert">
          {error.code === 'CHAT_TARGET_NOT_FOUND' ? 'Hiện chưa thể nhắn tin cho người này.' : error.message}
          {error.code === 'CHAT_CONSENT_REQUIRED' && <> <Link href="/messages/settings">Mở cài đặt tin nhắn</Link></>}
        </p>}
      </div>;
}
