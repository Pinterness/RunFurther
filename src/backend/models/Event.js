const mongoose = require("mongoose");
const { contentValidators, contentMessages, fieldValidators } = require('../lib/eventContent');

const contentValidation = field => ({ validator: contentValidators[field], message: contentMessages[field] });
const childValidation = field => ({ validator: fieldValidators[field], message: 'Nội dung không đúng giới hạn: ' + field });
// Kiểm kiểu gốc vì validator của Mongoose chỉ nhận giá trị sau khi ép kiểu.
const strictCast = (type, path) => value => {
  if (typeof value !== type) throw new mongoose.Error.CastError(type, value, path);
  return value;
};
const scheduleItemSchema = new mongoose.Schema({
  time: { type: String, required: true },
  label: { type: String, required: true, validate: childValidation('label') },
}, { _id: false });
const kitPickupSchema = new mongoose.Schema({
  place: { type: String, validate: childValidation('place') }, from: Date, to: Date,
  note: { type: String, validate: childValidation('note') },
}, { _id: false, minimize: false });
const addonSchema = new mongoose.Schema({
  code: { type: String, required: true, validate: childValidation('code') },
  name: { type: String, required: true, trim: true, validate: childValidation('name') },
  price: { type: Number, required: true, cast: strictCast('number', 'price'), validate: childValidation('price') },
  enabled: { type: Boolean, required: true, cast: strictCast('boolean', 'enabled'), validate: childValidation('enabled') },
}, { _id: false });

const dateInfoSchema = new mongoose.Schema(
  {
    raceDate: { type: Date, required: true },
    registrationStart: { type: Date, required: true },
    registrationEnd: { type: Date, required: true },
  },
  { _id: false },
);

const locationSchema = new mongoose.Schema(
  {
    city: { type: String, required: true, trim: true, maxlength: 100 },
    venue: { type: String, required: true, trim: true, maxlength: 200 },
  },
  { _id: false },
);

const eventSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      match: [
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        "Slug must use lowercase kebab-case",
      ],
    },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, validate: contentValidation('description') },
    schedule: { type: [scheduleItemSchema], default: undefined, castNonArrays: false, validate: contentValidation('schedule') },
    kitPickup: { type: kitPickupSchema, validate: contentValidation('kitPickup') },
    benefits: { type: [String], default: undefined, castNonArrays: false, validate: contentValidation('benefits') },
    // Thiếu trường là giải cũ dùng hai gói mặc định; [] là chủ giải chủ động không bán gói nào.
    addons: { type: [addonSchema], default: undefined, castNonArrays: false, validate: contentValidation('addons') },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true, index: true },
    activityRevision: { type: Number, default: 0, select: false },
    completedAt: { type: Date, default: null },
    moderation: {
      state: { type: String, enum: ['ACTIVE', 'HIDDEN', 'SUSPENDED'], default: 'ACTIVE' },
      reason: { type: String, default: '', maxlength: 1000 },
      reviewedAt: Date,
    },
    status: {
      type: String,
      enum: [
        "DRAFT",
        "PUBLISHED",
        "REGISTRATION_OPEN",
        "REGISTRATION_CLOSED",
        "COMPLETED",
        "CANCELLED",
      ],
      default: "DRAFT",
    },
    dateInfo: { type: dateInfoSchema, required: true },
    location: { type: locationSchema, required: true },
    organizerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      default: null,
    },
    bankTransferEnabled: { type: Boolean, default: true },
    bankAccountInfo: {
      bankBin: { type: String, default: '', trim: true },
      bankName: { type: String, default: "", trim: true },
      accountNo: { type: String, default: "", trim: true },
      accountName: { type: String, default: "", trim: true },
    },
    bannerUrl: { type: String, trim: true },
    logoUrl: { type: String, trim: true },
  },
  { timestamps: true, minimize: false },
);

// Danh sách giải công khai (P31) lọc theo trạng thái rồi sắp theo ngày chạy.
eventSchema.index({ status: 1, 'dateInfo.raceDate': 1 });

module.exports = mongoose.models.Event || mongoose.model("Event", eventSchema);
