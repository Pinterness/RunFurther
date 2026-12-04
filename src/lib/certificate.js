// Luật chứng nhận hoàn thành, dùng chung cho thẻ vé (/account) và trang /certificate/[registrationId].
// Khớp cách backend đếm thành tích: vé còn hiệu lực, có giờ chip thật hoặc giờ súng hợp lệ.
export const VALID_CHIP_TIME = /^[0-9]+:[0-5][0-9]:[0-5][0-9]$/;
const ACTIVE_STATUSES = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'];

// READY: in được chứng nhận. NO_RESULT: vé hợp lệ nhưng ban tổ chức chưa nhập kết quả.
// DID_NOT_FINISH: ban tổ chức đã ghi DNF (bỏ cuộc) hoặc DNS (không xuất phát) (P25), nên không có chứng nhận hoàn thành.
// UNAVAILABLE: vé đã hủy, đang hoặc đã chuyển nhượng, hoặc giải đã hủy.
export function certificateState(registration) {
  if (!registration || !ACTIVE_STATUSES.includes(registration.status) || registration.eventId?.status === 'CANCELLED') return 'UNAVAILABLE';
  if (['DNF', 'DNS', 'DQ'].includes(registration.finishResult?.status)) return 'DID_NOT_FINISH';
  return certificateTime(registration) ? 'READY' : 'NO_RESULT';
}

export function certificateTime(registration) {
  const result = registration?.finishResult;
  if (!result || ['DNF', 'DNS', 'DQ'].includes(result.status)) return null;
  if (VALID_CHIP_TIME.test(result.chipTime || '')) return { label: 'Thời gian chip', value: result.chipTime };
  if (VALID_CHIP_TIME.test(result.gunTime || '')) return { label: 'Giờ súng', value: result.gunTime };
  return null;
}

// Chữ hiện cho người chạy khi kết quả là DNF/DNS, dùng ở thẻ vé và trang chứng nhận.
export const DID_NOT_FINISH_LABELS = { DNF: 'DNF (bỏ cuộc)', DNS: 'DNS (không xuất phát)', DQ: 'DQ (truất quyền)' };

export const certificateHref = registration => `/certificate/${encodeURIComponent(registration._id)}`;
