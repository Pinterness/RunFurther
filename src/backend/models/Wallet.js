const mongoose = require('mongoose');

const walletSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    balance: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Phần của balance chỉ dùng để mua vé, không rút về ngân hàng và không mua trên marketplace (P24): tiền hoàn của
    // đơn trả qua chuyển khoản, vì khoản đó đang nằm ở ngân hàng chủ giải chứ không ở nền tảng. Luôn <= balance.
    lockedBalance: {
      type: Number,
      default: 0,
      min: 0,
    },
    currency: {
      type: String,
      default: 'VND',
      trim: true,
      uppercase: true,
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'SUSPENDED', 'CLOSED'],
      default: 'ACTIVE',
    },
  },
  { timestamps: true },
);

module.exports = mongoose.models.Wallet || mongoose.model('Wallet', walletSchema);
