// Một quan hệ theo dõi (P27): followerId theo dõi followeeId. Index unique làm cho theo dõi lại (kể cả hai request song
// song) chỉ có một dòng. Tắt hồ sơ cộng đồng xóa mọi quan hệ của người đó, cả hai chiều (postCleanup).
const mongoose = require('mongoose');

const followSchema = new mongoose.Schema({
  followerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  followeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  createdAt: { type: Date, required: true, default: Date.now },
});

followSchema.index({ followerId: 1, followeeId: 1 }, { unique: true });
// Đếm người theo dõi một hồ sơ và xóa theo chiều followeeId.
followSchema.index({ followeeId: 1 });

module.exports = mongoose.models.Follow || mongoose.model('Follow', followSchema);
