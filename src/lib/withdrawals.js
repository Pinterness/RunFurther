// Từ vựng chung của màn rút tiền: trang ví của người dùng và hàng chờ của Super Admin.

/** Nhãn tiếng Việt cho WithdrawalRequest.status, theo góc nhìn người rút. */
export const WITHDRAWAL_STATUS_LABELS = Object.freeze({
  PENDING: 'Đang chờ Super Admin nhận xử lý',
  PROCESSING: 'Super Admin đang chuyển khoản',
  PAID: 'Đã chuyển về ngân hàng',
  REJECTED: 'Bị từ chối · đã hoàn tiền vào ví',
  CANCELLED: 'Đã hủy · đã hoàn tiền vào ví',
});

/** Nhãn ngắn cho bộ lọc hàng chờ của Super Admin. */
export const WITHDRAWAL_FILTERS = Object.freeze([
  ['PENDING', 'Chờ nhận xử lý'],
  ['PROCESSING', 'Đang chuyển'],
  ['PAID', 'Đã chuyển'],
  ['REJECTED', 'Đã từ chối'],
  ['CANCELLED', 'Người dùng hủy'],
  ['', 'Tất cả'],
]);

/** Yêu cầu còn mở: tiền đang bị giữ, chưa có kết cục. */
export const OPEN_WITHDRAWAL_STATUSES = Object.freeze(['PENDING', 'PROCESSING']);

/** Số tiền rút tối thiểu khi API chưa trả lời (server vẫn là nơi quyết định). */
export const DEFAULT_WITHDRAW_MIN = 50_000;

/**
 * Nội dung chuyển khoản gợi ý cho Super Admin, để người nhận nhận ra khoản tiền trên sao kê.
 * @param {{ _id: string }} withdrawal Yêu cầu rút.
 * @returns {string} Ví dụ "RUNFURTHER RUT 9F3A2C".
 */
export function transferMemo(withdrawal) {
  return `RUNFURTHER RUT ${String(withdrawal._id).slice(-6).toUpperCase()}`;
}
