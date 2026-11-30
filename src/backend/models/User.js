const mongoose = require("mongoose");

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
