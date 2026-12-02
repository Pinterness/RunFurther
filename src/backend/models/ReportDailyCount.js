// Số báo cáo bài và bình luận một người đã gửi trong một ngày giờ Việt Nam (soát chuyên gia 30-11): chặn việc dùng tài
// khoản phụ báo cáo rác hàng loạt để đẩy báo cáo thật ra khỏi hàng chờ của Super Admin. Cùng cách đếm với PostDailyCount.
const mongoose = require('mongoose');
const { dailyCountSchema } = require('./PostDailyCount');

module.exports = mongoose.models.ReportDailyCount || mongoose.model('ReportDailyCount', dailyCountSchema());
