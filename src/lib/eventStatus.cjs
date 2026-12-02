// Luật chuyển trạng thái giải, dùng chung cho API (managementController) và ô chọn trạng thái ở EventEditor.
// COMPLETED và CANCELLED là trạng thái cuối: mở bán lại giải đã kết thúc hay đã hủy sẽ gỡ các lệnh chặn
// thanh toán, điểm danh và nhập kết quả của giải đó.
const EVENT_STATUS_TRANSITIONS = Object.freeze({
  DRAFT: ['PUBLISHED', 'REGISTRATION_OPEN', 'CANCELLED'],
  PUBLISHED: ['DRAFT', 'REGISTRATION_OPEN', 'CANCELLED'],
  REGISTRATION_OPEN: ['REGISTRATION_CLOSED', 'COMPLETED', 'CANCELLED'],
  REGISTRATION_CLOSED: ['REGISTRATION_OPEN', 'COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
});

const EVENT_STATUSES = Object.freeze(Object.keys(EVENT_STATUS_TRANSITIONS));

// Chỉ giải đang mở hoặc vừa đóng đăng ký mới nhận tiền: người giữ chỗ trước lúc đóng vẫn trả được suất đã giữ.
const PAYABLE_EVENT_STATUSES = Object.freeze(['REGISTRATION_OPEN', 'REGISTRATION_CLOSED']);

/**
 * Các trạng thái giải được phép chuyển tới từ trạng thái hiện tại (không gồm chính nó).
 * @param {string} current Trạng thái hiện tại.
 * @returns {readonly string[]} Danh sách trạng thái kế tiếp.
 */
function nextEventStatuses(current) {
  return EVENT_STATUS_TRANSITIONS[current] || [];
}

/**
 * Giữ nguyên trạng thái, hoặc chuyển theo đúng một bước trong bảng luật.
 * @param {string} from Trạng thái hiện tại.
 * @param {string} to Trạng thái muốn chuyển tới.
 * @returns {boolean} Có được chuyển hay không.
 */
function canChangeEventStatus(from, to) {
  return from === to || nextEventStatuses(from).includes(to);
}

module.exports = { EVENT_STATUSES, PAYABLE_EVENT_STATUSES, nextEventStatuses, canChangeEventStatus };
