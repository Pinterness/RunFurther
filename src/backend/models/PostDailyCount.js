// Số bài một người đã đăng trong một ngày giờ Việt Nam (P20, sửa sau code-review). Không đếm bằng số bài còn lại, vì
// xóa bài sẽ trả lại lượt và người spam đăng, xóa, đăng tiếp không giới hạn. Tăng bằng $inc có điều kiện count < trần
// trong cùng transaction với việc tạo bài, nên nhiều request song song cũng không vượt trần. Tự xóa sau 2 ngày.
// Bình luận (P27) dùng cùng cấu trúc trong collection riêng (CommentDailyCount), để không phải đổi index unique đang có.
const mongoose = require('mongoose');

const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

function dailyCountSchema() {
  const schema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    count: { type: Number, required: true, default: 0, min: 0 },
    expiresAt: { type: Date, required: true, default: () => new Date(Date.now() + TWO_DAYS_MS) },
  });
  schema.index({ userId: 1, day: 1 }, { unique: true });
  schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  return schema;
}

module.exports = mongoose.models.PostDailyCount || mongoose.model('PostDailyCount', dailyCountSchema());
module.exports.dailyCountSchema = dailyCountSchema;
