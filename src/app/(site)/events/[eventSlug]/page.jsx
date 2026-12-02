import Link from 'next/link';
import { getEvent } from '../../../../lib/events';
import VolunteerModal from '../../../../components/events/VolunteerModal';
import EventPhoto from '../../../../components/site/EventPhoto';
import { CalendarDays, MapPin } from 'lucide-react';
import { formatDate, formatDateTime, formatPrice } from '../../../../lib/format';
import { registrationPhase } from '../../../../lib/eventPhase';
import { bannerCaption } from '../../../../lib/imageCredits.cjs';
import EventForum from '../../../../components/site/posts/EventForum';
import { eventDescription, shareImageUrl } from '../../../../lib/seo';
import { API_BASE_URL } from '../../../../lib/apiUrl';
import { CANCEL_DEADLINE_DAYS, cancelDeadline } from '../../../../lib/cancellationPolicy.cjs';

// Title tab và mô tả trên Google là tên giải. getEvent dùng fetch nên Next gộp với lần gọi của trang (memoization),
// không gọi API hai lần; giải không tồn tại thì getEvent trả 404 như trang.
export async function generateMetadata({ params }) {
  const { eventSlug } = await params;
  const event = await getEvent(eventSlug);
  const description = eventDescription(event);
  const path = `/events/${encodeURIComponent(event.slug)}`;
  const image = shareImageUrl(event.bannerUrl, API_BASE_URL);
  return {
    title: event.name,
    description,
    alternates: { canonical: path },
    // openGraph của trang thay cả khối openGraph ở layout, nên lặp lại type, locale và siteName.
    openGraph: { type: 'website', locale: 'vi_VN', siteName: 'RunFurther', title: event.name, description, url: path, ...(image ? { images: [image] } : {}) },
  };
}

export default async function EventPage({ params }) {
  const { eventSlug } = await params;
  const event = await getEvent(eventSlug);
  // Trạng thái trong DB không tự đổi theo ngày, nên nút đăng ký xét cả khung giờ (cùng luật với backend lúc giữ chỗ).
  const phase = registrationPhase(event);
  // Ảnh bìa dùng ảnh Creative Commons hay ảnh AI thì ghi nguồn ngay tại ảnh, link tới mục tương ứng ở /nguon-anh.
  const credit = event.bannerUrl ? bannerCaption(event.slug) : null;

  return (
    <>
      <section className="event-cover">
        <EventPhoto src={event.bannerUrl} />
        {credit && <Link className="event-photo-credit" href={`/nguon-anh#${event.slug}`}>{credit}</Link>}
        <div className="event-cover-content">
          {event.logoUrl && <EventPhoto className="event-brand-logo" src={event.logoUrl} alt={'Logo ' + event.name} />}
          <span className="tag">RUNFURTHER / GIẢI CHẠY</span>
          <h1>{event.name}</h1>
          <p className="event-cover-meta"><span><MapPin size={18} strokeWidth={1.5} aria-hidden="true" />{event.location?.city}</span><span><CalendarDays size={18} strokeWidth={1.5} aria-hidden="true" />{formatDate(event.dateInfo.raceDate)}</span></p>
        </div>
      </section>

      <div className="event-layout">
        <section className="event-copy">
          <nav className="tabs">
            <Link className="active" href={`/events/${event.slug}`}>
              Tổng quan
            </Link>
            <Link href="#route">Địa điểm</Link>
            <Link href="#schedule">Lịch trình</Link>
            <Link href={`/events/${event.slug}/results`}>Kết quả</Link>
          </nav>

          <h2 id="route">Địa điểm tổ chức</h2>
          <p>{event.location?.venue} · {event.location?.city}</p>
          <h2 id="schedule">Lịch trình đăng ký</h2>
          <ul className="checklist">
            <li>Mở đăng ký: {formatDateTime(event.dateInfo.registrationStart)}.</li>
            <li>Đóng đăng ký: {formatDateTime(event.dateInfo.registrationEnd)}.</li>
            <li>Ngày chạy: {formatDateTime(event.dateInfo.raceDate)}.</li>
          </ul>
          <h2 id="cancellation">Chính sách hủy vé</h2>
          <ul className="checklist">
            <li>Tự hủy vé tới {formatDateTime(cancelDeadline(event))} ({CANCEL_DEADLINE_DAYS} ngày trước ngày chạy), hoàn 100% số đã trả vào ví RunFurther. Sau mốc này bạn vẫn nhượng vé được trên marketplace.</li>
            <li>Vé trả bằng chuyển khoản được hoàn vào phần ví chỉ dùng để mua vé, vì tiền đang ở tài khoản của ban tổ chức.</li>
            <li>Giải bị hủy thì mọi vé được hoàn 100%, không tính hạn.</li>
          </ul>
          <h2>Race-kit và quyền lợi</h2>
          <p>Thông tin chi tiết về race-kit, huy chương và quyền lợi do ban tổ chức công bố. Vui lòng xác nhận với ban tổ chức trước khi đăng ký.</p>
        </section>

        <aside className="card order-card">
          <h2>Đăng ký tham gia</h2>
          <small>CÁC CỰ LY THI ĐẤU</small>
          {event.categories.map(category => <div className="choice" key={category._id}>
            <span>{category.name}</span><b>{formatPrice(category.price)}</b>
          </div>)}

          {phase.open
            ? <Link className="button-primary" href={`/events/${event.slug}/register`}>
              Đăng ký – giữ chỗ 10 phút
            </Link>
            : <p className="order-closed"><b>{phase.label}.</b> {phase.key === 'upcoming'
              ? `Mở đăng ký lúc ${formatDateTime(event.dateInfo.registrationStart)}.`
              : 'Giải hiện không nhận đăng ký mới.'}</p>}

          {/* Volunteer Application Modal */}
          {/* Backend chỉ nhận tình nguyện viên khi ngày chạy còn ở phía trước (staffController.applyVolunteer). */}
          {!['finished', 'cancelled'].includes(phase.key) && <VolunteerModal eventId={event._id} eventName={event.name} />}
          {/* Cổng nhân sự chỉ dành cho người được ban tổ chức phân công, nên không nằm trên thanh tab chính của người chạy. */}
          <p className="staff-entry-note">Bạn là nhân sự của giải? <Link href={`/events/${event.slug}/staff-login`} className="staff-entry-link">Vào cổng nhân sự</Link></p>
        </aside>
      </div>
      {/* Thảo luận của riêng giải này (P27, cộng đồng). Client component, chỉ gọi API khi đã đăng nhập. */}
      <div className="runner-shell event-forum-shell"><EventForum eventId={String(event._id)} eventSlug={event.slug} open={!['DRAFT', 'CANCELLED'].includes(event.status)} /></div>
      {/* Điện thoại: thẻ đăng ký nằm cuối trang, nên giữ một thanh đăng ký ở đáy màn hình. Chỉ khi đang mở đăng ký:
          giải đã hủy, đã chạy hay chưa mở thì thanh không có nút nào, chỉ chiếm chỗ (soát chuyên gia 30-11). */}
      {phase.open && <aside className="event-mobile-cta" aria-label="Đăng ký nhanh">
        <span>Đang mở đăng ký</span>
        <Link className="button-primary" href={`/events/${event.slug}/register`}>Đăng ký – giữ chỗ 10 phút</Link>
      </aside>}
    </>
  );
}
