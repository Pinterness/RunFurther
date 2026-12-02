// Hồ sơ cộng đồng (spec D1, D2, 4.1): chỉ tồn tại khi người dùng tự bật và đã đồng ý. Tắt hồ sơ là xóa hẳn tài liệu,
// nên handle của hồ sơ đã xóa có thể được cấp lại cho người khác (T15). Không thêm trường nào vào User.
const mongoose = require('mongoose');

// 3–30 ký tự: chữ thường không dấu, số và dấu gạch; không bắt đầu hay kết thúc bằng dấu gạch.
const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

const communityProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    handle: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: HANDLE_PATTERN,
      validate: { validator: value => !value.includes('--'), message: 'Handle không được có hai dấu gạch liền nhau.' },
    },
    bio: { type: String, trim: true, maxlength: 160, default: '' },
    showClub: { type: Boolean, default: false },
    showResults: { type: Boolean, default: false },
    consentAt: { type: Date, required: true },
    consentVersion: { type: String, required: true },
    // Lần cuối đăng bài hay thích bài (P20). Không hiện ở API nào. Đăng bài và thích bài ghi trường này trong cùng
    // transaction với việc ghi bài hay lượt thích, nên nếu đúng lúc đó chủ hồ sơ tắt hồ sơ (deleteMine xóa tài liệu này)
    // thì hai transaction đụng nhau và một bên phải chạy lại: không bao giờ còn sót bài của người đã tắt hồ sơ.
    activeAt: { type: Date, default: null },
    // Lần cuối có người bắt đầu theo dõi hồ sơ này (P27). Cùng lý do với activeAt: theo dõi ghi trường này trong transaction,
    // nên chủ hồ sơ tắt hồ sơ đúng lúc đó thì hai bên đụng nhau, không còn sót quan hệ theo dõi mồ côi.
    followedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Danh sách /community lấy hồ sơ mới nhất trước; _id phá hòa khi hai hồ sơ cùng mili giây. Index phải có đủ hai trường
// thì MongoDB mới sắp bằng index, không phải quét và sắp cả collection.
communityProfileSchema.index({ createdAt: -1, _id: -1 });

const CommunityProfile = mongoose.models.CommunityProfile || mongoose.model('CommunityProfile', communityProfileSchema);

module.exports = CommunityProfile;
module.exports.HANDLE_PATTERN = HANDLE_PATTERN;
