const mongoose = require('mongoose');

// Bộ đếm số BIB của từng cự ly trong giải. Mỗi vé mới lấy số bằng $inc nguyên tử trong cùng transaction cấp vé,
// nên hai người thanh toán cùng lúc không bao giờ nhận trùng số.
const bibCounterSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventCategory', required: true },
    seq: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

bibCounterSchema.index({ eventId: 1, categoryId: 1 }, { unique: true });

module.exports = mongoose.model('BibCounter', bibCounterSchema);
