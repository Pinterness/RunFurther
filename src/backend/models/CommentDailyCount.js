// Số bình luận một người đã viết trong một ngày giờ Việt Nam (P27), cùng cách đếm với PostDailyCount.
const mongoose = require('mongoose');
const { dailyCountSchema } = require('./PostDailyCount');

module.exports = mongoose.models.CommentDailyCount || mongoose.model('CommentDailyCount', dailyCountSchema());
