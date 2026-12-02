// Chính sách hủy vé (P24), dùng chung cho API (cancellationService) và giao diện (trang giải, Vé của tôi), để hạn hủy
// in trên trang luôn khớp hạn server kiểm.
const CANCEL_DEADLINE_DAYS = 7;
const DAY_MS = 86400000;

/**
 * Hạn tự hủy của một giải: 7 ngày trước ngày chạy. Giải bị hủy thì không tính hạn (server kiểm riêng).
 * @param {{ dateInfo: { raceDate: Date|string } }} event Giải có ngày chạy.
 * @returns {Date} Mốc cuối cùng còn tự hủy được.
 */
function cancelDeadline(event) {
  return new Date(new Date(event.dateInfo.raceDate).getTime() - CANCEL_DEADLINE_DAYS * DAY_MS);
}

module.exports = { CANCEL_DEADLINE_DAYS, cancelDeadline };
