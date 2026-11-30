'use client';
// Mục "Thảo luận" trên trang giải (P27): diễn đàn của riêng giải này, để người chạy hẹn đi chung, hỏi kinh nghiệm hay hỏi
// nhượng vé. Không có giao dịch ở đây: trao đổi vé đi qua mục chuyển nhượng vé có sẵn. Khách chưa đăng nhập thấy lời mời
// đăng nhập và không gọi API (API bài đăng cần đăng nhập).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import PostFeed from './PostFeed';
import PostComposer from './PostComposer';
import { loginHref } from '../../../lib/communityClient';
import './posts.css';

export default function EventForum({ eventId, eventSlug }) {
  const [signedIn, setSignedIn] = useState(null);
  const here = '/events/' + eventSlug;
  useEffect(() => { setSignedIn(Boolean(localStorage.getItem('rf_token'))); }, []);
  const expired = () => { window.location.href = loginHref(here); };

  return <section className="post-section event-forum" aria-labelledby="event-forum-title">
    <h2 id="event-forum-title">Thảo luận</h2>
    <p className="post-meta">Hẹn chạy cùng, hỏi kinh nghiệm về giải. Muốn nhượng hay mua lại vé, bạn dùng mục <Link href="/marketplace">chuyển nhượng vé</Link> để tiền được giữ an toàn.</p>
    {signedIn === false && <p className="post-invite"><Link href={loginHref(here)}>Đăng nhập</Link> để xem và tham gia thảo luận về giải này.</p>}
    {signedIn && <PostFeed eventId={eventId} onExpired={expired} emptyText="Chưa có thảo luận nào về giải này. Bạn mở đầu nhé."
      composer={added => <PostComposer eventId={eventId} label="Viết bài thảo luận về giải này" onPosted={post => added({ ...post, registered: false })} onExpired={expired} />} />}
  </section>;
}
