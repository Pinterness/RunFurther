const mongoose = require("mongoose");

const paymentSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Booking",
      required: true,
    },
    transactionId: {
      type: String,
      default: null,
    },
    paymentMethod: {
      type: String,
      enum: ["WALLET", "VIETQR", "RUNPOINTS", "BANK_TRANSFER"],
      default: "VIETQR",
    },
    paidAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    // P24: phần giá trị của vé còn đang là tiền khóa (tiền hoàn của vé chuyển khoản, chỉ dùng mua vé). Mỗi lần bán lại,
    // người bán nhận phần khóa min(giá bán, lockedValue) và lockedValue giảm theo; lúc hoàn tiền, người giữ vé nhận phần
    // khóa min(số hoàn, lockedValue). Nhờ vậy tổng tiền khóa của cả chuỗi bán lại luôn bằng số tiền khóa ban đầu.
    // Không đặt mặc định: vé tạo trước khi có trường này dùng Booking.walletLockedUsed.
    lockedValue: {
      type: Number,
      min: 0,
    },
  },
  { _id: false },
);

const runnerProfileSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    phone: { type: String, required: true, trim: true },
    gender: { type: String, default: "Nam" },
    birthday: { type: String, trim: true },
    nationality: { type: String, default: "Việt Nam" },
    emergencyContact: { type: String, trim: true },
    emergencyPhone: { type: String, trim: true },
    club: { type: String, trim: true },
  },
  { _id: false },
);

const logisticsSchema = new mongoose.Schema(
  {
    shirtSize: {
      type: String,
      trim: true,
      enum: ["XS", "S", "M", "L", "XL", "2XL", "3XL", "XXL"],
      default: "M",
    },
    issuedShirtSize: {
      type: String,
      trim: true,
      enum: ["XS", "S", "M", "L", "XL", "2XL", "3XL", "XXL"],
    },
    hasCheckedIn: { type: Boolean, default: false },
    checkedInAt: { type: Date, default: null },
    checkedInBy: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', default: null },
    raceKitIssued: { type: Boolean, default: false },
    raceKitIssuedAt: { type: Date, default: null },
    raceKitIssuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', default: null },
    corral: { type: String, trim: true, maxlength: 30 },
    wave: { type: String, trim: true, maxlength: 30 },
  },
  { _id: false },
);

const finishResultSchema = new mongoose.Schema(
  {
    // P25: FINISHED (về đích), DNF (bỏ cuộc), DNS (không xuất phát). Kết quả cũ không có trường này mà có giờ hợp lệ
    // được coi là FINISHED. Luật kiểm nằm ở src/backend/lib/finishResult.js.
    status: { type: String, enum: ["FINISHED", "DNF", "DNS"] },
    chipTime: { type: String, trim: true },
    gunTime: { type: String, trim: true },
    gunTimeSec: { type: Number, min: 0 },
    overallRank: { type: Number },
    genderRank: { type: Number },
    categoryRank: { type: Number },
    certificateUrl: { type: String, trim: true },
  },
  { _id: false },
);

const registrationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
      required: true,
    },
    categoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "EventCategory",
      required: true,
    },
    bibNumber: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 30,
    },
    qrToken: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    status: {
      type: String,
      enum: [
        "CONFIRMED",
        "CHECKED_IN",
        "KIT_COLLECTED",
        "PENDING_TRANSFER",
        "TRANSFERRED",
        "CANCELLED",
      ],
      default: "CONFIRMED",
    },
    runnerProfile: {
      type: runnerProfileSchema,
      required: true,
    },
    payment: {
      type: paymentSchema,
      required: true,
    },
    logistics: {
      type: logisticsSchema,
      default: () => ({}),
    },
    finishResult: {
      type: finishResultSchema,
      default: null,
    },
    // Mọi đường sửa kết quả tăng revision và đổi nguồn, để hoàn tác ở trạm không xóa lần sửa của máy khác.
    finishRevision: { type: Number, default: 0, select: false },
    finishLogId: { type: mongoose.Schema.Types.ObjectId, ref: 'FinishLog', default: null, select: false },
  },
  { timestamps: true },
);

// A distinct key order/name coexists with both versions of the legacy event-first
// index, without dropping indexes or changing registration data at startup.
registrationSchema.index({ bibNumber: 1, eventId: 1 }, { name: 'unique_bib_per_event', unique: true, partialFilterExpression: { bibNumber: { $type: 'string' } } });
registrationSchema.index({ 'payment.bookingId': 1 }, { unique: true });
registrationSchema.index({ userId: 1, eventId: 1 });
// Bảng kết quả, tra cứu ở trạm và danh sách người chạy của ban tổ chức đều lọc theo giải trước (P23).
registrationSchema.index({ eventId: 1, categoryId: 1 });
registrationSchema.index({ status: 1 });

module.exports =
  mongoose.models.Registration ||
  mongoose.model("Registration", registrationSchema);
