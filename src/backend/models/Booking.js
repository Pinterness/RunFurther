const mongoose = require("mongoose");

const runnerInfoSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, trim: true, lowercase: true },
    phone: { type: String, required: true, trim: true, maxlength: 30 },
    gender: { type: String, enum: ["Nam", "Nữ", "Khác"], default: "Nam" },
    birthday: { type: String, trim: true },
    nationality: { type: String, default: "Việt Nam", trim: true },
    emergencyContact: { type: String, trim: true, maxlength: 120 },
    emergencyPhone: { type: String, trim: true, maxlength: 30 },
    shirtSize: {
      type: String,
      enum: ["XS", "S", "M", "L", "XL", "XXL", "3XL"],
      default: "M",
    },
    club: { type: String, trim: true, maxlength: 120 },
  },
  { _id: false },
);

const addonsSchema = new mongoose.Schema(
  {
    photoPackage: { type: Boolean, default: false },
    pastaParty: { type: Boolean, default: false },
  },
  { _id: false },
);

const addonSnapshotSchema = new mongoose.Schema({
  code: { type: String, required: true, immutable: true },
  name: { type: String, required: true, immutable: true },
  price: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
}, { _id: false });

const bookingSchema = new mongoose.Schema(
  {
    orderCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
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
    runnerInfo: {
      type: runnerInfoSchema,
      required: true,
    },
    addons: {
      type: addonsSchema,
      default: () => ({}),
    },
    // Giữ nguyên dịch vụ đã mua khi chủ giải đổi tên, đổi giá hoặc xóa gói; thiếu trường là đơn trước P28.
    addonSnapshot: { type: [addonSnapshotSchema], default: undefined, immutable: true },
    price: { type: Number, required: true, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    pointsDiscount: { type: Number, default: 0, min: 0 },
    finalAmount: { type: Number, required: true, min: 0 },
    // Phần tiền ví bị khóa (tiền hoàn của đơn chuyển khoản) đã dùng trả đơn này; hủy đơn thì phần này hoàn lại vẫn bị khóa.
    walletLockedUsed: { type: Number, default: 0, min: 0 },
    // Immutable checkout destination; organizer edits must not redirect an existing order.
    bankSnapshot: {
      type: new mongoose.Schema({ bankBin: String, bankName: String, accountNo: String, accountName: String }, { _id: false }),
      default: null,
      immutable: true,
    },
    paymentMethod: {
      type: String,
      enum: ["WALLET", "VIETQR", "RUNPOINTS"],
      default: "VIETQR",
    },
    status: {
      type: String,
      enum: ["HOLD", "EXPIRED", "PAID", "CANCELLED"],
      default: "HOLD",
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

bookingSchema.index({ expiresAt: 1 });
bookingSchema.index({ userId: 1, createdAt: -1 });

module.exports =
  mongoose.models.Booking || mongoose.model("Booking", bookingSchema);
