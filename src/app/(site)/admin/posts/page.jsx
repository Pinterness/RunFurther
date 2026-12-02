'use client';
// /admin/posts (P21): hàng chờ báo cáo bài đăng, chỉ cho Super Admin. Trang con riêng như /admin/messages. Server vẫn tự
// chặn bằng requireSuperAdmin; kiểm tra ở đây chỉ để không hiện khung trống cho người không có quyền.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '../../../../lib/clientApi';
import { loginHref } from '../../../../lib/communityClient';
import PostAdmin from '../../../../components/site/posts/PostAdmin';

const DENIED = 'Khu vực này chỉ dành cho Super Admin.';

export default function AdminPostsPage() {
  const router = useRouter();
  const [state, setState] = useState('loading'), [error, setError] = useState('');
  const expired = () => router.replace(loginHref('/admin/posts'));
  const deny = () => { setState('denied'); setError(DENIED); };

  async function check() {
    setState('loading'); setError('');
    try {
      const { user } = await api('/auth/me');
      if (user.systemRole === 'SUPER_ADMIN') setState('allowed'); else deny();
    } catch (failure) {
      if (failure.status === 401) expired();
      else { setState('error'); setError(failure.message); }
    }
  }
  useEffect(() => {
    if (!localStorage.getItem('rf_token')) { expired(); return; }
    check();
  }, []);

  return <div className="chat-shell">
    <div className="runner-page-heading chat-heading"><div><p className="section-index">Quản trị RunFurther</p><h1>Kiểm duyệt bài đăng</h1></div><Link className="text-action" href="/admin">Về trang kiểm duyệt</Link></div>
    {state === 'loading' && <p className="chat-state" role="status">Đang kiểm tra quyền…</p>}
    {error && <p className="notice notice-error" role="alert">{error}{state === 'error' && <> <button type="button" onClick={check}>Thử lại</button></>}</p>}
    {state === 'allowed' && <PostAdmin onExpired={expired} onForbidden={deny} />}
  </div>;
}
