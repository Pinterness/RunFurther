'use client';
import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../../lib/clientApi';
import { certificateState, certificateTime, DID_NOT_FINISH_LABELS } from '../../../../lib/certificate';
import { distanceNote, formatDate } from '../../../../lib/format';
import '../../../../components/site/certificate.css';

const OBJECT_ID = /^[a-f0-9]{24}$/i;

// Một ô số liệu trên chứng nhận; không có giá trị (ví dụ ban tổ chức chưa nhập hạng) thì không hiện ô.
function Stat({ label, value }) {
  if (value === undefined || value === null || value === '') return null;
  return <div className="certificate-stat"><dt>{label}</dt><dd>{value}</dd></div>;
}

// Chứng nhận hoàn thành của một vé. Chỉ chủ vé xem được: GET /registrations/:id trả 403 cho người khác.
// In hoặc lưu PDF bằng hộp thoại in của trình duyệt (window.print), CSS @media print đặt khổ A4 ngang.
export default function CertificatePage({ params }) {
  const { registrationId } = use(params);
  const [state, setState] = useState({ phase: 'loading' });

  useEffect(() => {
    let active = true;
    async function load() {
      if (!OBJECT_ID.test(registrationId)) { setState({ phase: 'blocked' }); return; }
      if (!localStorage.getItem('rf_token')) { setState({ phase: 'guest' }); return; }
      try {
        const { registration } = await api('/registrations/' + registrationId);
        if (active) setState({ phase: certificateState(registration), registration });
      } catch (error) {
        if (!active) return;
        if (error.status === 401) setState({ phase: 'guest' });
        else if (error.status === 403 || error.status === 404) setState({ phase: 'blocked' });
        else setState({ phase: 'error', message: error.message });
      }
    }
    load();
    return () => { active = false; };
  }, [registrationId]);

  const { phase, registration } = state;
  const runner = registration?.runnerProfile?.fullName;
  const event = registration?.eventId;
  // Tên tab cũng là tên file gợi ý khi chọn "Lưu dưới dạng PDF".
  useEffect(() => {
    if (phase === 'READY') document.title = ['Chứng nhận hoàn thành', runner, event?.name, 'RunFurther'].filter(Boolean).join(' · ');
  }, [phase, runner, event?.name]);

  if (phase === 'loading') return <div className="runner-shell" role="status">Đang tải chứng nhận...</div>;
  if (phase === 'guest') {
    const next = encodeURIComponent('/certificate/' + registrationId);
    return <div className="runner-shell certificate-message"><h1>Đăng nhập để xem chứng nhận</h1><p>Chứng nhận hoàn thành chỉ mở được bằng tài khoản đã mua vé.</p><Link className="button-primary" href={'/login?next=' + next}>Đăng nhập</Link></div>;
  }
  if (phase === 'blocked') return <div className="runner-shell certificate-message"><h1>Không xem được chứng nhận này</h1><p>Chứng nhận chỉ hiện với chủ vé. Hãy mở từ Vé của tôi trong trang tài khoản. Muốn kiểm tra thành tích của người khác, tra BIB trên trang kết quả công khai của giải.</p><Link className="button-dark" href="/account">Về Vé của tôi</Link></div>;
  if (phase === 'error') return <div className="runner-shell certificate-message"><h1>Chưa tải được chứng nhận</h1><p role="alert" className="notice notice-error">{state.message}</p><Link className="button-dark" href="/account">Về Vé của tôi</Link></div>;
  if (phase === 'DID_NOT_FINISH') return <div className="runner-shell certificate-message"><h1>Vé này không có chứng nhận hoàn thành</h1><p>Ban tổ chức giải {event?.name} ghi nhận vé {registration.bibNumber ? `BIB ${registration.bibNumber} ` : ''}là {DID_NOT_FINISH_LABELS[registration.finishResult.status]}. Nếu kết quả này chưa đúng, hãy liên hệ ban tổ chức để họ sửa lại.</p><Link className="button-dark" href="/account">Về Vé của tôi</Link></div>;
  if (phase === 'NO_RESULT') return <div className="runner-shell certificate-message"><h1>Chưa có chứng nhận</h1><p>Vé {registration.bibNumber ? `BIB ${registration.bibNumber} ` : ''}của giải {event?.name} chưa có thời gian về đích. Chứng nhận sẽ có sau khi ban tổ chức nhập kết quả.</p><Link className="button-dark" href="/account">Về Vé của tôi</Link></div>;
  if (phase === 'UNAVAILABLE') return <div className="runner-shell certificate-message"><h1>Vé này không có chứng nhận</h1><p>Vé đã hủy, đang hoặc đã chuyển nhượng, hoặc giải đã hủy, nên không cấp chứng nhận hoàn thành.</p><Link className="button-dark" href="/account">Về Vé của tôi</Link></div>;

  const result = registration.finishResult;
  const time = certificateTime(registration);
  const category = registration.categoryId;
  const place = [event?.location?.venue, event?.location?.city].filter(Boolean).join(', ');
  // Đường dẫn kết quả công khai để người xem bản in tự đối chiếu BIB (trang chỉ hiện khi đã tải xong, nên có window).
  const resultsPath = event?.slug && registration.bibNumber ? `/events/${event.slug}/results?search=${encodeURIComponent(registration.bibNumber)}` : null;
  return <div className="certificate-page">
    <div className="certificate-toolbar">
      <Link className="text-action" href="/account">← Vé của tôi</Link>
      <button type="button" className="button-dark" onClick={() => window.print()}>In / Lưu PDF</button>
    </div>
    <p className="certificate-tip">Trong hộp thoại in, chọn máy in "Lưu dưới dạng PDF" (Save as PDF), khổ A4 ngang, và bật "Đồ họa nền" (Background graphics) để giữ màu.</p>
    <article className="certificate-sheet" aria-label="Chứng nhận hoàn thành">
      <header className="certificate-head"><span className="certificate-brand">runfurther<span>.</span></span><span className="certificate-kind">Chứng nhận hoàn thành</span></header>
      <div className="certificate-body">
        <p className="certificate-lead">Chứng nhận vận động viên</p>
        <h1 className="certificate-runner">{runner}</h1>
        <p className="certificate-line">đã hoàn thành cự ly <strong>{category?.name}{distanceNote(category?.name, category?.distance)}</strong> tại</p>
        <h2 className="certificate-event">{event?.name}</h2>
        <p className="certificate-when">{formatDate(event?.dateInfo?.raceDate)}{place ? ` · ${place}` : ''}</p>
      </div>
      <dl className="certificate-stats">
        <Stat label={time.label} value={time.value} />
        <Stat label="Hạng chung" value={result.overallRank} />
        <Stat label="Hạng cự ly" value={result.categoryRank} />
        <Stat label="Hạng giới tính" value={result.genderRank} />
        <Stat label="BIB" value={registration.bibNumber} />
      </dl>
      <footer className="certificate-foot">
        <span>Số liệu do ban tổ chức giải nhập trên RunFurther.{resultsPath ? ` Đối chiếu tại ${window.location.host}${resultsPath}` : ''}</span>
        <span>Mã chứng nhận {registration._id}</span>
      </footer>
    </article>
  </div>;
}
