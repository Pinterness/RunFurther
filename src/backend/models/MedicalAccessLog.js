const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'EventAccount', required: true },
  caseId: { type: mongoose.Schema.Types.ObjectId, ref: 'MedicalCase', default: null },
  registrationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration', default: null },
  action: { type: String, enum: ['READ', 'LIST', 'CONTACT', 'AUDIT'], required: true },
  accessedAt: { type: Date, default: Date.now },
  purgeAt: { type: Date, required: true },
}, { versionKey: false });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ eventId: 1, _id: -1 });
module.exports = mongoose.models.MedicalAccessLog || mongoose.model('MedicalAccessLog', schema);
