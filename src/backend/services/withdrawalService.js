// Nghiệp vụ rút tiền ví về ngân hàng. SePay chỉ nhận tiền vào, không chuyển tiền ra, nên rút tiền là thao tác tay của
// Super Admin. Để không ai tiêu trùng số tiền đang chờ chuyển, tiền bị giữ (DEBIT) ngay khi người dùng gửi yêu cầu.
// Mọi thay đổi số dư đi qua changeBalance trong một transaction, với idempotencyKey riêng cho từng yêu cầu.
const User = require('../models/User');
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
const TRANSFER_REF_LENGTH = { min: 3, max: 100 };
const NOTE_LENGTH = { min: 3, max: 500 };
const STATUSES = ['PENDING', 'PROCESSING', 'PAID', 'REJECTED', 'CANCELLED'];
// Yêu cầu còn mở: tiền đang bị giữ và chưa có kết cục (chờ, hoặc Super Admin đã nhận xử lý).
const OPEN_STATUSES = ['PENDING', 'PROCESSING'];
const LIST_LIMIT = 50;
const ADMIN_LIST_LIMIT = 100;

const holdKey = (id) => `withdraw-hold:${id}`;
// Hủy và từ chối dùng chung một khóa hoàn tiền: dù hai thao tác chạy đua nhau, sổ cái chỉ nhận một lần hoàn.
const refundKey = (id) => `withdraw-refund:${id}`;
const vnd = (amount) => `${amount.toLocaleString('vi-VN')}đ`;

const cleanText = (value) => (typeof value === 'string' ? value.trim() : '');
// Tên ngân hàng và tên chủ tài khoản hiện trên thẻ của Super Admin: bỏ ký tự điều khiển (Cc) và ký tự định dạng vô hình
// (Cf: khoảng trắng không độ rộng, ký tự đảo chiều chữ U+202E...), để không ai làm admin đọc nhầm tên khi chuyển tiền.
const cleanBankText = (value) => cleanText(typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, '') : value);
const textOk = (value) => value.length >= TEXT_LENGTH.min && value.length <= TEXT_LENGTH.max;

/**
 * Kiểm và làm sạch tài khoản nhận tiền. Chỉ nhận chuỗi, nên toán tử Mongo như { $gt: '' } bị từ chối.
 * @param {unknown} bank Dữ liệu người dùng gửi lên.
 * @returns {{ name: string, accountNumber: string, accountName: string }} Tài khoản đã làm sạch.
 */
function parseBank(bank) {
  const name = cleanBankText(bank?.name);
  const accountNumber = cleanText(bank?.accountNumber);
  const accountName = cleanBankText(bank?.accountName);
  assert(
    textOk(name) && ACCOUNT_NUMBER_PATTERN.test(accountNumber) && textOk(accountName),
    400,
    'Nhập đủ tên ngân hàng, số tài khoản (6–20 chữ số) và tên chủ tài khoản.',
    ERROR_CODES.WITHDRAW_INVALID_BANK,
  );
  return { name, accountNumber, accountName };
}

/**
 * Che số tài khoản cho mọi chỗ không cần số đầy đủ. Số từ 10 chữ số giữ 4 số cuối; số ngắn hơn (tối thiểu 6) chỉ giữ 2,
 * để không lộ gần hết số.
 * @param {string} accountNumber Số tài khoản đầy đủ.
 * @returns {string} Ví dụ "••••6789" hoặc "••••56".
 */
const maskAccountNumber = (accountNumber) => {
  const digits = String(accountNumber);
  return `••••${digits.slice(digits.length >= 10 ? -4 : -2)}`;
};
const maskBank = (item) => ({ ...item, bank: { ...item.bank, accountNumber: maskAccountNumber(item.bank.accountNumber) } });

/**
 * Dạng trả về cho chủ yêu cầu: số tài khoản bị che, không có người nhận xử lý hay người duyệt.
 * @param {object} request Yêu cầu rút (document hoặc object thường).
 * @returns {object} Yêu cầu đã che dữ liệu nhạy cảm.
 */
function presentForOwner(request) {
  const value = request.toObject?.() ?? request;
  const { decidedBy, claimedBy, ...rest } = value;
  return maskBank(rest);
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
        'Bạn đang có một yêu cầu rút tiền chưa xong. Hãy chờ xử lý xong hoặc hủy yêu cầu đó (khi còn chờ) trước.',
        ERROR_CODES.WITHDRAW_PENDING_EXISTS,
      );
    }
    throw error;
  }
}

const notFound = () =>
  httpError(404, 'Không tìm thấy yêu cầu rút tiền.', ERROR_CODES.WITHDRAW_NOT_FOUND);
// Id sai định dạng trả 404 như id không tồn tại, thay vì để Mongoose ném CastError thành lỗi 500.
const assertId = (id) => {
  if (!OBJECT_ID_PATTERN.test(String(id))) throw notFound();
};
const alreadyDecided = () =>
  httpError(409, 'Yêu cầu rút tiền này đã được xử lý trước đó.', ERROR_CODES.WITHDRAW_ALREADY_DECIDED);

/**
 * Chuyển trạng thái một yêu cầu, chỉ khi nó đang ở một trong các trạng thái `from`. Điều kiện nằm ngay trong lệnh cập
 * nhật, nên hai thao tác chạy cùng lúc (hủy đúng lúc admin nhận xử lý, "Đã chuyển" đúng lúc "Từ chối") chỉ có một bên
 * đổi được; bên kia nhận 409.
 * @param {object} filter Điều kiện tìm yêu cầu, ví dụ { _id, userId } để chỉ chủ yêu cầu đụng tới được.
 * @param {string[]} from Các trạng thái được phép đi ra.
 * @param {object} update Các trường đặt thêm (status, decidedBy, decidedAt...).
 * @param {import('mongoose').ClientSession} session Transaction đang chạy.
 * @param {Record<string, () => Error>} [conflicts] Lỗi riêng theo trạng thái hiện tại, thay cho "đã được xử lý".
 * @returns {Promise<object>} Yêu cầu sau khi đổi trạng thái.
 */
async function moveFrom(filter, from, update, session, conflicts = {}) {
  assertId(filter._id);
  const moved = await WithdrawalRequest.findOneAndUpdate(
    { ...filter, status: { $in: from } },
    { $set: update },
    { new: true, session, runValidators: true },
  );
  if (moved) return moved;
  const current = await WithdrawalRequest.findOne(filter).select('status').session(session).lean();
  if (!current) throw notFound();
  throw (conflicts[current.status] ?? alreadyDecided)();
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
      allowInactive: true,
    },
    session,
  );
  return ledger.balanceAfter;
}

/**
 * Người dùng tự hủy yêu cầu và nhận lại tiền đã giữ, chỉ khi yêu cầu còn chờ. Khi Super Admin đã nhận xử lý (có thể
 * đang chuyển khoản trong app ngân hàng) thì không hủy được nữa, nếu không nền tảng sẽ trả tiền hai lần.
 * @param {{ userId: string, id: string }} input Chủ yêu cầu (từ phiên đăng nhập) và id yêu cầu.
 * @returns {Promise<{ withdrawal: object, balance: number }>} Yêu cầu đã hủy và số dư sau khi hoàn.
 */
function cancelWithdrawal({ userId, id }) {
  return transaction(async (session) => {
    const withdrawal = await moveFrom(
      { _id: id, userId },
      ['PENDING'],
      // Không ghi decidedBy: ô đó dành cho Super Admin đã quyết định, hàng chờ hiện tên người trong ô này.
      { status: 'CANCELLED', decidedAt: new Date() },
      session,
      {
        PROCESSING: () => httpError(
          409,
          'Super Admin đang chuyển khoản cho yêu cầu này nên không hủy được nữa. Nếu cần, hãy liên hệ hỗ trợ.',
          ERROR_CODES.WITHDRAW_PROCESSING,
        ),
      },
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

/**
 * Hàng chờ của Super Admin, kèm trạng thái tài khoản người rút để biết yêu cầu nào không được chuyển tiền. Số tài khoản
 * đầy đủ chỉ có ở yêu cầu đang chuyển (PROCESSING), lúc admin thật sự cần để chuyển khoản; các trạng thái khác bị che.
 * Đang chờ
 * hoặc đang chuyển thì cũ nhất trước (xử lý theo thứ tự gửi), các trạng thái khác thì mới nhất trước.
 * @param {unknown} status Bộ lọc trạng thái từ query; bỏ trống là tất cả.
 * @returns {Promise<object[]>} Tối đa ADMIN_LIST_LIMIT yêu cầu.
 */
async function listForAdmin(status) {
  assert(
    status === undefined || STATUSES.includes(status),
    400,
    'Bộ lọc trạng thái không hợp lệ.',
    ERROR_CODES.INVALID_QUERY,
  );
  const order = OPEN_STATUSES.includes(status) ? 1 : -1;
  const items = await WithdrawalRequest.find(status ? { status } : {})
    .populate('userId', 'fullName email status')
    .populate('claimedBy', 'fullName')
    .populate('decidedBy', 'fullName')
    .sort({ createdAt: order, _id: order })
    .limit(ADMIN_LIST_LIMIT)
    .lean();
  return items.map((item) => (item.status === 'PROCESSING' ? item : maskBank(item)));
}

function requiredText(value, { min, max }, message, code) {
  const text = cleanText(value);
  assert(text.length >= min && text.length <= max, 400, message, code);
  return text;
}

/**
 * Kiểm trước mọi quyết định của Super Admin:
 * - người duyệt không phải chủ yêu cầu (tách quyền, giống quy tắc không tự duyệt lệnh nạp của chính mình);
 * - với thao tác làm tiền thật đi ra (nhận xử lý, đã chuyển): tài khoản và ví của người rút còn hoạt động. Tài khoản bị
 *   khóa hay ví bị tạm khóa thì chỉ được từ chối, tiền về lại ví.
 * @param {string} id Id yêu cầu.
 * @param {string} adminId Super Admin đang thao tác.
 * @param {import('mongoose').ClientSession} session Transaction đang chạy.
 * @param {{ paysOut?: boolean }} [options] paysOut: thao tác dẫn tới chuyển tiền ra.
 * @returns {Promise<void>}
 */
async function assertCanDecide(id, adminId, session, { paysOut = false } = {}) {
  assertId(id);
  const withdrawal = await WithdrawalRequest.findById(id).select('userId').session(session).lean();
  if (!withdrawal) throw notFound();
  assert(
    String(withdrawal.userId) !== String(adminId),
    403,
    'Bạn không thể tự duyệt yêu cầu rút tiền của chính mình.',
    ERROR_CODES.WITHDRAW_SELF_DECISION,
  );
  if (!paysOut) return;
  const [user, wallet] = await Promise.all([
    User.findById(withdrawal.userId).select('status').session(session).lean(),
    Wallet.findOne({ userId: withdrawal.userId }).select('status').session(session).lean(),
  ]);
  assert(
    user?.status === 'ACTIVE' && wallet?.status === 'ACTIVE',
    409,
    'Tài khoản hoặc ví của người rút đang bị khóa, nên không chuyển tiền ra. Hãy từ chối để tiền về lại ví.',
    ERROR_CODES.WITHDRAW_ACCOUNT_LOCKED,
  );
}

/**
 * Super Admin nhận xử lý một yêu cầu đang chờ, trước khi mở app ngân hàng chuyển khoản. Từ lúc này người dùng không tự
 * hủy được nữa, và chỉ người nhận xử lý mới thấy đủ số tài khoản để chuyển.
 * @param {{ adminId: string, id: string }} input Super Admin và id yêu cầu.
 * @returns {Promise<object>} Yêu cầu ở trạng thái PROCESSING.
 */
function claimWithdrawal({ adminId, id }) {
  return transaction(async (session) => {
    await assertCanDecide(id, adminId, session, { paysOut: true });
    return moveFrom({ _id: id }, ['PENDING'], { status: 'PROCESSING', claimedBy: adminId, claimedAt: new Date() }, session);
  });
}

/**
 * Super Admin xác nhận đã chuyển khoản tay, chỉ sau khi đã nhận xử lý. Không động tới số dư, vì tiền đã bị giữ từ lúc
 * người dùng gửi yêu cầu. Bắt buộc mã giao dịch ngân hàng và lưu ai bấm, lúc nào, để đối chiếu khi có khiếu nại.
 * @param {{ adminId: string, id: string, transferRef: unknown }} input Người duyệt, id yêu cầu, mã giao dịch.
 * @returns {Promise<object>} Yêu cầu đã chuyển sang PAID.
 */
function markWithdrawalPaid({ adminId, id, transferRef }) {
  const ref = requiredText(
    transferRef,
    TRANSFER_REF_LENGTH,
    'Nhập mã giao dịch của lần chuyển khoản (3–100 ký tự) để đối chiếu sao kê.',
    ERROR_CODES.WITHDRAW_TRANSFER_REF_REQUIRED,
  );
  return transaction(async (session) => {
    await assertCanDecide(id, adminId, session, { paysOut: true });
    // Mỗi mã giao dịch chỉ xác nhận được một yêu cầu: một lần chuyển không thể "che" cho hai yêu cầu (index unique).
    const reused = await WithdrawalRequest.exists({ transferRef: ref, _id: { $ne: id } }).session(session);
    assert(!reused, 409, 'Mã giao dịch này đã dùng cho một yêu cầu rút khác. Kiểm lại sao kê.', ERROR_CODES.WITHDRAW_TRANSFER_REF_USED);
    return moveFrom(
      { _id: id },
      ['PROCESSING'],
      { status: 'PAID', transferRef: ref, decidedBy: adminId, decidedAt: new Date() },
      session,
      {
        PENDING: () => httpError(
          409,
          'Hãy bấm "Nhận xử lý" trước khi chuyển khoản, để người dùng không hủy được trong lúc bạn chuyển.',
          ERROR_CODES.WITHDRAW_NOT_CLAIMED,
        ),
      },
    );
  });
}

/**
 * Super Admin từ chối và hoàn lại tiền đã giữ, khi yêu cầu đang chờ hoặc đã nhận xử lý (ví dụ ngân hàng báo sai số tài
 * khoản). Lý do được lưu và hiện cho người dùng.
 * @param {{ adminId: string, id: string, adminNote: unknown }} input Người duyệt, id yêu cầu, lý do.
 * @returns {Promise<{ withdrawal: object, balance: number }>} Yêu cầu đã từ chối và số dư của người rút sau khi hoàn.
 */
function rejectWithdrawal({ adminId, id, adminNote }) {
  const note = requiredText(
    adminNote,
    NOTE_LENGTH,
    'Nhập lý do từ chối (3–500 ký tự); người dùng sẽ thấy lý do này.',
    ERROR_CODES.WITHDRAW_NOTE_REQUIRED,
  );
  return transaction(async (session) => {
    await assertCanDecide(id, adminId, session);
    const withdrawal = await moveFrom(
      { _id: id },
      OPEN_STATUSES,
      { status: 'REJECTED', adminNote: note, decidedBy: adminId, decidedAt: new Date() },
      session,
    );
    return { withdrawal, balance: await refundHold(withdrawal, session) };
  });
}

module.exports = {
  WITHDRAW_LIMITS,
  maskAccountNumber,
  presentForOwner,
  createWithdrawal,
  cancelWithdrawal,
  listOwnWithdrawals,
  listForAdmin,
  claimWithdrawal,
  markWithdrawalPaid,
  rejectWithdrawal,
};
