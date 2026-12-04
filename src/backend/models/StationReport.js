const mongoose = require('mongoose');
const { STATION_KINDS } = require('../../lib/stationKinds.cjs');
const { UUID, validReportPayload } = require('../lib/raceOpsFields');

const stationReportSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true },
  role: { type: String, enum: Object.keys(STATION_KINDS), required: true },
  stationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Station', required: true },
  kind: { type: String, enum: ['URGENT', 'SUPPLY', 'INCIDENT', 'NOTE', 'DNF_PENDING', 'SWEEP'], required: true },
  bibNumber: { type: String, trim: true, uppercase: true, maxlength: 30 },
  registrationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration' },
  severity: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH'], default: 'LOW' },
  payload: { type: mongoose.Schema.Types.Mixed, default: () => ({}), validate: {
    validator: validReportPayload, message: 'Nội dung báo cáo phải là object tối đa 3 tầng, chuỗi tối đa 2000 ký tự và JSON tối đa 4096 byte.',
  } },
  occurredAt: { type: Date },
  purgeAt: { type: Date },
  status: { type: String, enum: ['OPEN', 'ACKNOWLEDGED', 'CLOSED'], default: 'OPEN' },
  acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', default: null },
  acknowledgedAt: { type: Date, default: null },
  closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', default: null },
  closedAt: { type: Date, default: null },
  clientId: { type: String, required: true, trim: true, lowercase: true, match: [UUID, 'Mã gửi lại phải là UUID hợp lệ.'] },
}, { timestamps: true });
// UUID bắt buộc để các báo cáo không bị đụng khóa ở giá trị null khi máy gửi lại sau mất sóng.
stationReportSchema.index({ eventId: 1, clientId: 1 }, { unique: true });
stationReportSchema.index({ eventId: 1, status: 1, createdAt: 1 });
stationReportSchema.index({ eventId: 1, updatedAt: 1, _id: 1 });
stationReportSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0, partialFilterExpression: { purgeAt: { $exists: true } } });
module.exports = mongoose.models.StationReport || mongoose.model('StationReport', stationReportSchema);
