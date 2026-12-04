'use client';
import { API_BASE_URL, readApiJson } from '../../../../../lib/apiUrl';

import { useState, useEffect, use } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { staffLoginDestination } from '../../../../../lib/staffNavigation.mjs';

export default function StaffLoginPage({ params }) {
  const unwrappedParams = use(params);
  const eventSlug = unwrappedParams.eventSlug;
  const router = useRouter();

  const [event, setEvent] = useState(null);
  const [pinCode, setPinCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    async function loadEvent() {
      try {
        const apiUrl = API_BASE_URL;
        const res = await fetch(`${apiUrl}/events/${eventSlug}`);
        const data = await readApiJson(res);
        if (!res.ok) throw Error(data.message || 'Không tải được giải.');
        setEvent(data.event);
      } catch (err) {
        setError(err.message);
      }
    }
    loadEvent();
  }, [eventSlug]);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!pinCode.trim() || !event?._id) return;

    setError('');
    setLoading(true);

    try {
      const apiUrl = API_BASE_URL;
      const res = await fetch(`${apiUrl}/staff/events/${event._id}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loginCode: pinCode.trim().toUpperCase() }),
      });

      const data = await readApiJson(res);
      if (!res.ok) {
        throw new Error(data.message || 'Mã PIN nhân viên không đúng.');
      }

      if (typeof window !== 'undefined') {
        sessionStorage.setItem('rf_staff', JSON.stringify(data.staff));
      }

      const sessionResponse = await fetch(`${apiUrl}/staff/events/${event._id}/session`, { cache: 'no-store', headers: { 'x-login-code': data.staff.loginCode } });
      const session = await readApiJson(sessionResponse);
      if (!sessionResponse.ok) throw Error(session.message || 'Chưa xác nhận được phân công hiện tại.');
      router.push(`/events/${eventSlug}/staff${staffLoginDestination(session)}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="staff-shell" style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
      <section className="staff-task" style={{ maxWidth: 420, width: '100%', background: 'var(--surface)', padding: 32, borderRadius: 'var(--radius-panel)', border: '1px solid var(--border)', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
        <span className="staff-kicker" style={{ fontSize: 12, color: 'var(--accent-strong)', fontWeight: 700, letterSpacing: 1.5, textTransform: 'uppercase' }}>
          RUNFURTHER · ĐĂNG NHẬP NHÂN SỰ
        </span>
        <h1 style={{ fontSize: 24, fontWeight: 800, margin: '8px 0' }}>Sẵn sàng cho ngày thi đấu?</h1>
        <p className="muted" style={{ fontSize: 14, color: 'var(--muted)', marginBottom: 20 }}>
          Nhập mã nhân sự do ban tổ chức cấp cho sự kiện <b>{event?.name || 'giải chạy'}</b>. Nếu đã được duyệt, bạn có thể xem mã trong Tài khoản → Tình nguyện viên.
        </p>

        {error && (
          <div style={{ background: '#fee2e2', color: '#b91c1c', padding: '10px 14px', borderRadius: 'var(--radius-panel)', fontSize: 14, marginBottom: 16 }}>
            {error}
          </div>
        )}

        <p style={{ marginBottom: 20 }}>Bạn là người tạo giải? <Link href={'/login?next=' + encodeURIComponent(`/events/${eventSlug}/staff/ops`)} onClick={() => sessionStorage.removeItem('rf_staff')} style={{ textDecoration: 'underline' }}>Đăng nhập tài khoản ban tổ chức</Link>.</p>
        <p style={{ marginBottom: 20 }}>Bạn trực Y tế? <Link href={'/login?next=' + encodeURIComponent(`/events/${eventSlug}/staff/medical`)} onClick={() => sessionStorage.removeItem('rf_staff')} style={{ textDecoration: 'underline' }}>Đăng nhập tài khoản Y tế</Link>. Y tế không sử dụng mã nhân sự.</p>
        <form onSubmit={handleLogin}>
          <div className="field" style={{ marginBottom: 20 }}>
            <label htmlFor="staff-code" style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>
              Mã nhân sự
            </label>
            <input
              id="staff-code"
              type="password"
              maxLength={50}
              required
              value={pinCode}
              onChange={(e) => setPinCode(e.target.value.toUpperCase())}
              placeholder="Nhập mã được cấp"
              autoCapitalize="characters"
              style={{
                width: '100%',
                padding: '12px 14px',
                borderRadius: 'var(--radius-control)',
                border: '2px solid var(--forest)',
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: 2,
                textAlign: 'center',
              }}
            />
          </div>

          <button
            className="button button-dark"
            type="submit"
            disabled={loading || !event}
            style={{
              width: '100%',
              padding: '14px',
              color: '#fff',
              borderRadius: 'var(--radius-control)',
              fontWeight: 700,
              fontSize: 16,
              border: 'none',
              cursor: loading ? 'not-allowed' : 'pointer',
            }}
          >
            {loading ? 'Đang xác thực...' : 'Đăng Nhập Vào Trạm'}
          </button>
        </form>
      </section>
    </main>
  );
}
