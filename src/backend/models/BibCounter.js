const mongoose = require('mongoose');

// Bộ đếm số BIB theo tiền tố (12 ký tự đầu của mã cự ly) trong giải. Đếm theo tiền tố chứ không theo cự ly, vì hai
// cự ly có thể ra cùng tiền tố (mã trùng 12 ký tự đầu, hoặc đổi mã rồi tạo cự ly mới dùng lại mã cũ): đếm riêng thì
// chúng tranh nhau cùng dãy số và một cự ly bị chặn bán vé. Mỗi vé lấy số bằng $inc nguyên tử trong cùng transaction
// cấp vé, nên hai người thanh toán cùng lúc không bao giờ nhận trùng số.
const bibCounterSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    prefix: { type: String, required: true, maxlength: 12 },
    seq: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

bibCounterSchema.index({ eventId: 1, prefix: 1 }, { unique: true });

module.exports = mongoose.models.BibCounter || mongoose.model('BibCounter', bibCounterSchema);

/**
 * Gỡ index unique cũ { eventId, categoryId } (bản đầu của bộ đếm, khóa theo cự ly) nếu DB còn giữ. Doc mới không có
 * categoryId nên index cũ coi mọi doc cùng giải là trùng. Gọi được nhiều lần.
 * @returns {Promise<boolean>} true nếu vừa gỡ.
 */
module.exports.dropLegacyIndexes = async function dropLegacyIndexes() {
  const Model = module.exports;
  const indexes = await Model.collection.indexes().catch(() => []);
  if (!indexes.some(index => index.name === 'eventId_1_categoryId_1')) return false;
  await Model.collection.dropIndex('eventId_1_categoryId_1');
  return true;
};
