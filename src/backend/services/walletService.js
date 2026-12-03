const mongoose = require('mongoose');
const Wallet = require('../models/Wallet');
const Ledger = require('../models/Ledger');
const transaction = require('./transaction');
const { assert } = require('../lib/errors');
const ERROR_CODES = require('../lib/errorCodes');

// allowInactive: chỉ cho CREDIT, dùng khi trả lại đúng số tiền hệ thống đã giữ của người dùng (ví dụ hoàn tiền rút bị hủy
// hay bị từ chối). Ví bị tạm khóa vẫn nhận lại tiền của chính mình, nếu không số tiền đó kẹt mãi ở trạng thái giữ.
// locked: chỉ cho CREDIT, phần của amount cộng vào lockedBalance (chỉ dùng mua vé, không rút được; P24).
// useLocked: chỉ cho DEBIT mua vé, tiêu tiền bị khóa trước. Mọi lần trừ tiền khác (rút tiền, marketplace) chỉ được
// dùng phần tiền thường balance - lockedBalance. Ledger.lockedAmount ghi phần tiền khóa đã cộng hoặc đã tiêu.
async function changeBalance({ userId, amount, type, referenceType, referenceId, key, allowInactive = false, locked = 0, useLocked = false }, session) {
  assert(session, 500, 'A transaction is required.');
  assert(Number.isSafeInteger(amount) && amount > 0, 400, 'Amount must be a positive integer in VND.');
  assert(['CREDIT', 'DEBIT'].includes(type), 400, 'Invalid ledger type.');
  assert(Number.isSafeInteger(locked) && locked >= 0 && locked <= amount && (locked === 0 || type === 'CREDIT'), 400, 'Invalid locked amount.');
  const existing = await Ledger.findOne({ idempotencyKey: key }).session(session);
  if (existing) {
    const owner = await Wallet.findOne({ _id: existing.walletId, userId }).session(session);
    assert(owner && existing.amount === amount && existing.type === type && existing.referenceType === referenceType && String(existing.referenceId) === String(referenceId), 409, 'Payment key was used for a different operation.');
    return existing;
  }
  let wallet = await Wallet.findOne({ userId }).session(session);
  if (!wallet && type === 'CREDIT') {
    [wallet] = await Wallet.create([{ userId, balance: 0, currency: 'VND' }], { session });
  }
  assert(wallet && (wallet.status === 'ACTIVE' || (allowInactive && type === 'CREDIT')), 409, 'Active wallet is required.');
  assert(type !== 'DEBIT' || wallet.balance >= amount, 409, 'Insufficient wallet balance.');
  const lockedBefore = wallet.lockedBalance || 0;
  assert(type !== 'DEBIT' || useLocked || wallet.balance - lockedBefore >= amount, 409,
    'Tiền hoàn từ vé trả bằng chuyển khoản chỉ dùng để mua vé giải chạy, không rút hay mua trên marketplace được.', ERROR_CODES.WALLET_LOCKED_FUNDS);
  const lockedAmount = type === 'CREDIT' ? locked : (useLocked ? Math.min(lockedBefore, amount) : 0);
  const before = wallet.balance;
  wallet.balance += type === 'CREDIT' ? amount : -amount;
  wallet.lockedBalance = lockedBefore + (type === 'CREDIT' ? lockedAmount : -lockedAmount);
  assert(Number.isSafeInteger(wallet.balance), 400, 'Wallet balance exceeds supported range.');
  await wallet.save({ session });
  const [ledger] = await Ledger.create([{
    transactionId: new mongoose.Types.ObjectId(), walletId: wallet._id, type, amount,
    balanceBefore: before, balanceAfter: wallet.balance,
    source: type === 'DEBIT' ? 'WALLET' : referenceType,
    destination: type === 'DEBIT' ? referenceType : 'WALLET',
    referenceType, referenceId, idempotencyKey: key, lockedAmount,
  }], { session });
  return ledger;
}
// Trả tiền vé bằng ví: được tiêu tiền bị khóa (ledger.lockedAmount cho biết đã tiêu bao nhiêu).
async function processPayment(userId, amount, referenceType, referenceId, key, session) {
  const work = async (s) => ({ ledger: await changeBalance({ userId, amount, type: 'DEBIT', referenceType, referenceId, key, useLocked: true }, s) });
  return session ? work(session) : transaction(work);
}
module.exports = { processPayment, changeBalance };

