const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  publicId: { type: String, required: true, unique: true },
  kind: { type: String, enum: ['posts', 'marketplace'], required: true },
  cleanupAt: { type: Date, default: null },
});
schema.index({ cleanupAt: 1 });

module.exports = mongoose.models.ContentImage || mongoose.model('ContentImage', schema);
