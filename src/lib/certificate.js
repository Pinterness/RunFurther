// Luật chứng nhận hoàn thành, dùng chung cho thẻ vé (/account) và trang /certificate/[registrationId].
// Khớp cách backend đếm thành tích (registrationController.getMyAchievements): vé còn hiệu lực, chip time giờ:phút:giây.
export const VALID_CHIP_TIME = /^[0-9]+:[0-5][0-9]:[0-5][0-9]$/;
const ACTIVE_STATUSES = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'];

// READY: in được chứng nhận. NO_RESULT: vé hợp lệ nhưng ban tổ chức chưa nhập kết quả.
// UNAVAILABLE: vé đã hủy, đang hoặc đã chuyển nhượng, hoặc giải đã hủy.
export function certificateState(registration) {
  if (!registration || !ACTIVE_STATUSES.includes(registration.status) || registration.eventId?.status === 'CANCELLED') return 'UNAVAILABLE';
  return VALID_CHIP_TIME.test(registration.finishResult?.chipTime || '') ? 'READY' : 'NO_RESULT';
}

export const certificateHref = registration => `/certificate/${encodeURIComponent(registration._id)}`;
