// Nghiệp vụ rút tiền ví về ngân hàng. SePay chỉ nhận tiền vào, không chuyển tiền ra, nên rút tiền là thao tác tay của
// Super Admin. Để không ai tiêu trùng số tiền đang chờ chuyển, tiền bị giữ (DEBIT) ngay khi người dùng gửi yêu cầu.
// Mọi thay đổi số dư đi qua changeBalance trong một transaction, với idempotencyKey riêng cho từng yêu cầu.
const Wallet = require('../models/Wallet');
const WithdrawalRequest = require('../models/WithdrawalRequest');
const ERROR_CODES = require('../lib/errorCodes');
const { assert, httpError } = require('../lib/errors');
const transaction = require('./transaction');
const { changeBalance } = require('./walletService');

const WITHDRAW_LIMITS = Object.freeze({ min: 50_000 });
const ACCOUNT_NUMBER_PATTERN = /^\d{6,20}$/;
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const TEXT_LENGTH = { min: 2, max: 100 };
const LIST_LIMIT = 50;

const holdKey = (id) => `withdraw-hold:${id}`;
// Hủy và từ chối dùng chung một khóa hoàn tiền: dù hai thao tác chạy đua nhau, sổ cái chỉ nhận một lần hoàn.
const refundKey = (id) => `withdraw-refund:${id}`;
const vnd = (amount) => `${amount.toLocaleString('vi-VN')}đ`;

const cleanText = (value) => (typeof value === 'string' ? value.trim() : '');
const textOk = (value) => value.length >= TEXT_LENGTH.min && value.length <= TEXT_LENGTH.max;

/**
 * Kiểm và làm sạch tài khoản nhận tiền. Chỉ nhận chuỗi, nên toán tử Mongo như { $gt: '' } bị từ chối.
 * @param {unknown} bank Dữ liệu người dùng gửi lên.
 * @returns {{ name: string, accountNumber: string, accountName: string }} Tài khoản đã làm sạch.
 */
function parseBank(bank) {
  const name = cleanText(bank?.name);
  const accountNumber = cleanText(bank?.accountNumber);
  const accountName = cleanText(bank?.accountName);
  assert(
    textOk(name) && ACCOUNT_NUMBER_PATTERN.test(accountNumber) && textOk(accountName),
    400,
    'Nhập đủ tên ngân hàng, số tài khoản (6–20 chữ số) và tên chủ tài khoản.',
    ERROR_CODES.WITHDRAW_INVALID_BANK,
  );
  return { name, accountNumber, accountName };
}

/**
 * Che số tài khoản, chỉ giữ 4 số cuối, cho mọi chỗ hiển thị phía người dùng.
 * @param {string} accountNumber Số tài khoản đầy đủ.
 * @returns {string} Ví dụ "••••6789".
 */
const maskAccountNumber = (accountNumber) => `••••${String(accountNumber).slice(-4)}`;

/**
 * Dạng trả về cho chủ yêu cầu: số tài khoản bị che, không có người duyệt.
 * @param {object} request Yêu cầu rút (document hoặc object thường).
 * @returns {object} Yêu cầu đã che dữ liệu nhạy cảm.
 */
function presentForOwner(request) {
  const value = request.toObject?.() ?? request;
  const { decidedBy, ...rest } = value;
  return { ...rest, bank: { ...value.bank, accountNumber: maskAccountNumber(value.bank.accountNumber) } };
}

const isPendingDuplicate = (error) => error?.code === 11000 && Boolean(error.keyPattern?.userId);

/**
 * Tạo yêu cầu rút và giữ tiền trong cùng một transaction: hoặc cả hai cùng xảy ra, hoặc không gì xảy ra.
 * @param {{ userId: string, amount: unknown, bank: unknown }} input Người rút (từ phiên đăng nhập), số tiền, tài khoản nhận.
 * @returns {Promise<{ withdrawal: object, balance: number }>} Yêu cầu vừa tạo và số dư sau khi giữ tiền.
 */
async function createWithdrawal({ userId, amount, bank }) {
  assert(
    Number.isSafeInteger(amount) && amount >= WITHDRAW_LIMITS.min,
    400,
    `Số tiền rút phải là số nguyên, tối thiểu ${vnd(WITHDRAW_LIMITS.min)}.`,
    ERROR_CODES.WITHDRAW_INVALID_AMOUNT,
  );
  const cleanBank = parseBank(bank);
  try {
    return await transaction(async (session) => {
      const wallet = await Wallet.findOne({ userId }).session(session);
      assert(
        !wallet || wallet.status === 'ACTIVE',
        409,
        'Ví của bạn đang bị tạm khóa nên chưa thể rút tiền. Vui lòng liên hệ hỗ trợ.',
        ERROR_CODES.WALLET_INACTIVE,
      );
      assert(
        wallet && wallet.balance >= amount,
        400,
        `Số dư không đủ. Bạn có thể rút tối đa ${vnd(wallet?.balance ?? 0)}.`,
        ERROR_CODES.WITHDRAW_INSUFFICIENT,
      );
      const [withdrawal] = await WithdrawalRequest.create([{ userId, amount, bank: cleanBank }], { session });
      const ledger = await changeBalance(
        { userId, amount, type: 'DEBIT', referenceType: 'WITHDRAWAL', referenceId: withdrawal._id, key: holdKey(withdrawal._id) },
        session,
      );
      return { withdrawal, balance: ledger.balanceAfter };
    });
  } catch (error) {
    if (isPendingDuplicate(error)) {
      throw httpError(
        409,
        'Bạn đang có một yêu cầu rút tiền chờ xử lý. Hãy chờ xử lý xong hoặc hủy yêu cầu đó trước.',
        ERROR_CODES.WITHDRAW_PENDING_EXISTS,
      );
    }
    throw error;
  }
}

const notFound = () =>
  httpError(404, 'Không tìm thấy yêu cầu rút tiền.', ERROR_CODES.WITHDRAW_NOT_FOUND);

/**
 * Chuyển một yêu cầu đang chờ sang trạng thái cuối. Điều kiện status: 'PENDING' nằm ngay trong lệnh cập nhật, nên hai
 * thao tác chạy cùng lúc (hủy hai lần, hoặc hủy đúng lúc admin từ chối) chỉ có một bên đổi được trạng thái.
 * @param {object} filter Điều kiện tìm yêu cầu, ví dụ { _id, userId } để chỉ chủ yêu cầu đụng tới được.
 * @param {object} update Các trường đặt thêm (status, decidedBy, decidedAt...).
 * @param {import('mongoose').ClientSession} session Transaction đang chạy.
 * @returns {Promise<object>} Yêu cầu sau khi đổi trạng thái.
 */
async function closePending(filter, update, session) {
  if (!OBJECT_ID_PATTERN.test(String(filter._id))) throw notFound();
  const closed = await WithdrawalRequest.findOneAndUpdate(
    { ...filter, status: 'PENDING' },
    { $set: update },
    { new: true, session, runValidators: true },
  );
  if (closed) return closed;
  if (!(await WithdrawalRequest.exists(filter).session(session))) throw notFound();
  throw httpError(
    409,
    'Yêu cầu rút tiền này đã được xử lý trước đó.',
    ERROR_CODES.WITHDRAW_ALREADY_DECIDED,
  );
}

/**
 * Hoàn lại số tiền đã giữ của một yêu cầu bị hủy hoặc bị từ chối.
 * @param {object} withdrawal Yêu cầu vừa đóng.
 * @param {import('mongoose').ClientSession} session Transaction đang chạy.
 * @returns {Promise<number>} Số dư sau khi hoàn.
 */
async function refundHold(withdrawal, session) {
  const ledger = await changeBalance(
    {
      userId: withdrawal.userId,
      amount: withdrawal.amount,
      type: 'CREDIT',
      referenceType: 'WITHDRAWAL_REFUND',
      referenceId: withdrawal._id,
      key: refundKey(withdrawal._id),
    },
    session,
  );
  return ledger.balanceAfter;
}

/**
 * Người dùng tự hủy yêu cầu còn chờ và nhận lại tiền đã giữ.
 * @param {{ userId: string, id: string }} input Chủ yêu cầu (từ phiên đăng nhập) và id yêu cầu.
 * @returns {Promise<{ withdrawal: object, balance: number }>} Yêu cầu đã hủy và số dư sau khi hoàn.
 */
function cancelWithdrawal({ userId, id }) {
  return transaction(async (session) => {
    const withdrawal = await closePending(
      { _id: id, userId },
      { status: 'CANCELLED', decidedBy: userId, decidedAt: new Date() },
      session,
    );
    return { withdrawal, balance: await refundHold(withdrawal, session) };
  });
}

/**
 * Các yêu cầu rút của một người, mới nhất trước, đã che số tài khoản.
 * @param {string} userId Chủ yêu cầu.
 * @returns {Promise<object[]>} Tối đa LIST_LIMIT yêu cầu.
 */
async function listOwnWithdrawals(userId) {
  const items = await WithdrawalRequest.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(LIST_LIMIT).lean();
  return items.map(presentForOwner);
}

module.exports = {
  WITHDRAW_LIMITS,
  maskAccountNumber,
  presentForOwner,
  createWithdrawal,
  cancelWithdrawal,
  listOwnWithdrawals,
};
