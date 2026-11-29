// Giai đoạn đăng ký của một giải, tính theo trạng thái và ngày giờ thật. Trạng thái trong DB không tự đổi theo ngày
// (giải Cần Thơ vẫn REGISTRATION_OPEN dù đã quá hạn từ 31-10), nên nhãn và nút đăng ký phải xét cả khung giờ. Luật
// mở đăng ký giống hệt backend lúc giữ chỗ (bookingController.createBookingHold): REGISTRATION_OPEN và
// registrationStart <= now < registrationEnd; thiếu một trong hai mốc thì không mở.

const time = value => (value ? new Date(value).getTime() : NaN);
const phase = (key, label, open = false) => ({ key, label, open });

/**
 * @param {{ status?: string, dateInfo?: { registrationStart?: string|Date, registrationEnd?: string|Date, raceDate?: string|Date } }} event
 * @param {Date} [now]
 * @returns {{ key: 'open'|'upcoming'|'closed'|'finished'|'cancelled'|'unavailable', label: string, open: boolean }}
 */
export function registrationPhase(event, now = new Date()) {
  const t = now.getTime();
  const { registrationStart, registrationEnd, raceDate } = event?.dateInfo || {};
  const status = event?.status;
  if (status === 'CANCELLED') return phase('cancelled', 'Giải đã hủy');
  if (status === 'COMPLETED' || time(raceDate) <= t) return phase('finished', 'Giải đã diễn ra');
  if (status === 'REGISTRATION_OPEN') {
    const start = time(registrationStart), end = time(registrationEnd);
    if (start > t) return phase('upcoming', 'Sắp mở đăng ký');
    if (!(start <= t) || !(end > t)) return phase('closed', 'Đã đóng đăng ký');
    return phase('open', 'Đang mở đăng ký', true);
  }
  if (status === 'REGISTRATION_CLOSED') return phase('closed', 'Đã đóng đăng ký');
  // Đã công bố mà chưa mở: chỉ gọi là "sắp mở" khi mốc mở còn ở phía trước, để trang không in một giờ mở đã qua.
  if (status === 'PUBLISHED' && time(registrationStart) > t) return phase('upcoming', 'Sắp mở đăng ký');
  return phase('unavailable', 'Chưa mở đăng ký');
}

/**
 * Câu nhắc ban tổ chức khi trạng thái trong DB không còn khớp ngày thật, ví dụ vẫn "Mở đăng ký" dù đã quá hạn.
 * Trang công khai và trợ lý AI đã theo ngày thật; câu này giúp chủ giải biết để đổi trạng thái. Rỗng khi khớp.
 * @returns {string}
 */
export function staleStatusNote(event, now = new Date()) {
  const phase = registrationPhase(event, now);
  if (phase.key === 'finished' && ['PUBLISHED', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED'].includes(event?.status)) {
    return 'Ngày chạy đã qua. Hãy chuyển giải sang trạng thái kết thúc.';
  }
  if (event?.status === 'PUBLISHED' && phase.key === 'unavailable' && time(event?.dateInfo?.registrationEnd) > now.getTime()) {
    return 'Đã tới giờ mở đăng ký nhưng giải vẫn ở trạng thái công bố. Hãy chuyển sang Mở đăng ký.';
  }
  if (event?.status === 'REGISTRATION_OPEN' && !phase.open) {
    return phase.key === 'upcoming' ? 'Chưa tới giờ mở đăng ký nên người chạy chưa đăng ký được.' : 'Đã quá hạn đăng ký. Người chạy không đăng ký được nữa; hãy đổi trạng thái hoặc gia hạn.';
  }
  return '';
}
