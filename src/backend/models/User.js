const mongoose = require("mongoose");

// Ảnh đại diện (P29). Không lưu file hay Buffer: ảnh tự tải nằm trên Cloudinary, DB chỉ giữ mã ảnh (publicId) và số
// phiên bản Cloudinary trả về; hình có sẵn chỉ giữ mã hình. Đường dẫn hiển thị được dựng lại khi trả về
// (services/avatar.js), nên document chỉ tăng vài chục byte và đổi kiểu cắt ảnh sau này không phải sửa dữ liệu cũ.
const avatarSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['upload', 'preset'], required: true },
    presetId: { type: String, maxlength: 40 },
    publicId: { type: String, maxlength: 120 },
    version: { type: Number, min: 1 },
    updatedAt: { type: Date, required: true },
  },
  { _id: false },
);

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, "Please provide a valid email address"],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    fullName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    phone: {
      type: String,
      trim: true,
      maxlength: 30,
    },
    walletId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Wallet",
      default: null,
    },
    avatarTheme: { type: String, enum: ['forest', 'clay', 'ocean', 'plum'], default: 'forest' },
    // null: chưa có ảnh, giao diện vẽ chữ viết tắt theo avatarTheme như trước.
    avatar: { type: avatarSchema, default: null },
    // Người dưới 16 tuổi tự xác nhận "Bố mẹ đã biết mình đổi ảnh đại diện" ở lần tải ảnh đầu (lời tự xác nhận, không
    // phải xác minh phụ huynh). Giữ lại cả khi xóa ảnh.
    avatarGuardianAckAt: { type: Date, default: undefined },
    // Mã ảnh vừa cấp cho lần tải đang chờ xác nhận (mỗi lần xin chữ ký một mã ngẫu nhiên). Bước xác nhận chỉ nhận đúng mã
    // này và xóa nó ngay, nên một phản hồi tải lên cũ (chữ ký vẫn đúng) không dựng lại được ảnh đã xóa hay đã bị gỡ.
    avatarPendingId: { type: String, maxlength: 120, default: undefined },
    // Ảnh không còn ai dùng mà lần xóa trên Cloudinary bị lỗi (ảnh cũ sau khi đổi, ảnh tải dở). Lần thao tác ảnh sau xóa
    // lại, để ảnh mặt cũ không nằm mãi trên mạng (soát 12-02). Chỉ server đọc, không trả ra API.
    avatarTrash: { type: [{ type: String, maxlength: 120 }], default: undefined },
    // Lần Super Admin gỡ ảnh đại diện không phù hợp gần nhất: ai gỡ và lúc nào.
    avatarRemovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
    avatarRemovedAt: { type: Date, default: undefined },
    systemRole: {
      type: String,
      enum: ["RUNNER", "USER", "ORGANIZER", "SUPER_ADMIN"],
      default: "RUNNER",
    },
    status: {
      type: String,
      enum: ["ACTIVE", "BANNED"],
      default: "ACTIVE",
    },
    // Mốc đổi mật khẩu hoặc bị khóa: token nào cấp trước mốc này bị từ chối (services/authToken.js).
    passwordChangedAt: { type: Date, default: null },
    // Super Admin vừa đặt lại mật khẩu tạm: người dùng phải tự đổi mật khẩu mới trước khi dùng tiếp.
    mustChangePassword: { type: Boolean, default: false },
    // Lần khóa hoặc mở khóa gần nhất do Super Admin làm (trang quản trị, tab Người dùng).
    statusReason: { type: String, trim: true, maxlength: 1000, default: null },
    statusChangedAt: { type: Date, default: null },
    statusChangedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Lần Super Admin đặt lại mật khẩu gần nhất: ai làm và lúc nào, để truy được nếu có người đăng nhập thay chủ tài khoản.
    passwordResetBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    passwordResetAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.models.User || mongoose.model("User", userSchema);
