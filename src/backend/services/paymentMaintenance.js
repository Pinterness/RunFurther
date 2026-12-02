// Job nền chạy mỗi 30 giây (server.js): nhả chỗ các đơn giữ chỗ quá hạn, rồi xử lý lại biên nhận SePay đang chờ.
// Hai việc nằm ở hai khối try riêng: nhả chỗ lỗi giữa chừng thì tiền chuyển khoản đã về vẫn được xử lý tiếp.
// Gọi qua đối tượng module (không tách hàm ra biến) để test thay được từng việc.
const bookingService = require('./bookingService');
const sepayService = require('./sepayService');

async function runPaymentMaintenance() {
  const report = { expiry: 'ok', receipts: 'ok' };
  try {
    Object.assign(report, await bookingService.expireBookings());
  } catch (error) {
    report.expiry = 'failed';
    console.error('Payment maintenance: nhả chỗ đơn quá hạn thất bại:', error.message);
  }
  try {
    await sepayService.resumePendingReceipts();
  } catch (error) {
    report.receipts = 'failed';
    console.error('Payment maintenance: xử lý lại biên nhận SePay thất bại:', error.message);
  }
  return report;
}

module.exports = { runPaymentMaintenance };
