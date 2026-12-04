const mongoose = require('mongoose');
const { TRIAGE, PROBLEMS, OUTCOMES } = require('../../lib/staffMedical.cjs');
const medicalCaseSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  stationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Station', required: true },
  registrationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration', default: null },
  bibNumber: { type: String, maxlength: 30 },
  unknownDescription: { type: String, maxlength: 500 },
  triage: { type: String, enum: Object.keys(TRIAGE), required: true },
  problem: { type: String, enum: Object.keys(PROBLEMS), required: true },
  issue: { type: String, maxlength: 2000 },
  treatment: { type: String, maxlength: 2000 },
  openedAt: { type: Date, required: true, default: Date.now },
  status: { type: String, enum: ['OPEN', 'CLOSED'], default: 'OPEN' },
  outcome: { type: String, enum: Object.keys(OUTCOMES) },
  hospitalName: { type: String, maxlength: 200 },
  closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  closedAt: Date,
  purgeAt: { type: Date, required: true },
}, { timestamps: true });
medicalCaseSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
medicalCaseSchema.index({ eventId: 1, status: 1, _id: 1 });
module.exports = mongoose.models.MedicalCase || mongoose.model('MedicalCase', medicalCaseSchema);
