// P26 · Rút tiền ví: model yêu cầu rút, giữ tiền khi tạo, hủy, Super Admin duyệt hoặc từ chối, và biên lai.
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-withdraw-test-secret';
// Bộ giới hạn tần suất đếm theo tài khoản; test gọi nhiều lần nên nâng ngưỡng lên.
process.env.WITHDRAW_RATE_LIMIT = '1000';

const { app } = require('../src/backend/server');
const ERROR_CODES = require('../src/backend/lib/errorCodes');
const Ledger = require('../src/backend/models/Ledger');
const Wallet = require('../src/backend/models/Wallet');
const WithdrawalRequest = require('../src/backend/models/WithdrawalRequest');
const { processPayment } = require('../src/backend/services/walletService');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_wallet_withdraw' });
const { createUser, request } = harness;

const BANK = { name: 'Vietcombank', accountNumber: '0123456789', accountName: 'NGUYEN VAN A' };

before(harness.start);
after(harness.stop);

const balanceOf = async (user) => (await Wallet.findOne({ userId: user.id }).lean()).balance;
const withdraw = (user, amount, bank = BANK) =>
  request('/withdrawals', { method: 'POST', as: user, body: { amount, bank } });

// Số dư phải bằng số dư ban đầu cộng tổng CREDIT trừ tổng DEBIT trong Ledger (harness tạo ví với số dư sẵn, không ghi sổ).
async function assertLedgerMatches(user, startingBalance) {
  const wallet = await Wallet.findOne({ userId: user.id }).lean();
  const entries = await Ledger.find({ walletId: wallet._id }).lean();
  const net = entries.reduce((sum, entry) => sum + (entry.type === 'CREDIT' ? entry.amount : -entry.amount), 0);
  assert.equal(wallet.balance, startingBalance + net);
  assert.ok(wallet.balance >= 0);
}

describe('Model WithdrawalRequest', () => {
  const create = (userId, extra = {}) =>
    WithdrawalRequest.create({ userId, amount: 50_000, bank: BANK, ...extra });

  it('mỗi người chỉ có một yêu cầu đang chờ; yêu cầu đã xử lý không chặn yêu cầu mới', async () => {
    const user = await createUser();
    const other = await createUser();
    const first = await create(user.id);

    assert.equal(first.status, 'PENDING');
    await assert.rejects(
      create(user.id),
      (error) => error.code === 11000 && error.keyPattern?.userId === 1,
    );
    // Người khác vẫn tạo được yêu cầu chờ của riêng họ.
    await create(other.id);

    first.status = 'PAID';
    await first.save();
    const next = await create(user.id);
    assert.equal(next.status, 'PENDING');
    assert.equal(await WithdrawalRequest.countDocuments({ userId: user.id }), 2);
  });

  it('từ chối trạng thái lạ, số tiền không phải số nguyên dương và thiếu thông tin ngân hàng', async () => {
    const user = await createUser();

    await assert.rejects(create(user.id, { status: 'DONE' }), { name: 'ValidationError' });
    await assert.rejects(create(user.id, { amount: 0 }), { name: 'ValidationError' });
    await assert.rejects(create(user.id, { amount: 50_000.5 }), { name: 'ValidationError' });
    await assert.rejects(
      create(user.id, { bank: { name: 'Vietcombank', accountName: 'NGUYEN VAN A' } }),
      { name: 'ValidationError' },
    );
    assert.equal(await WithdrawalRequest.countDocuments({ userId: user.id }), 0);
  });

  it('có index tra theo người dùng và trạng thái', async () => {
    const indexes = await WithdrawalRequest.collection.indexes();
    const keys = indexes.map((index) => JSON.stringify(index.key));

    assert.ok(keys.includes(JSON.stringify({ userId: 1, status: 1 })));
    assert.ok(keys.includes(JSON.stringify({ status: 1, createdAt: -1 })));
  });
});

describe('POST /api/withdrawals: tạo yêu cầu rút và giữ tiền', () => {
  it('giữ tiền ngay trong ví, ghi một DEBIT có khóa withdraw-hold và chỉ trả 4 số cuối tài khoản', async () => {
    const user = await createUser({ balance: 200_000 });

    const created = await withdraw(user, 80_000);

    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { withdrawal } = created.body;
    assert.deepEqual(
      { status: withdrawal.status, amount: withdrawal.amount, bankName: withdrawal.bank.name },
      { status: 'PENDING', amount: 80_000, bankName: 'Vietcombank' },
    );
    assert.equal(withdrawal.bank.accountNumber, '••••6789');
    assert.equal(JSON.stringify(created.body).includes(BANK.accountNumber), false);
    assert.equal(created.body.balance, 120_000);
    assert.equal(await balanceOf(user), 120_000);

    const hold = await Ledger.findOne({ idempotencyKey: `withdraw-hold:${withdrawal._id}` }).lean();
    assert.deepEqual(
      { type: hold.type, amount: hold.amount, referenceType: hold.referenceType, referenceId: String(hold.referenceId) },
      { type: 'DEBIT', amount: 80_000, referenceType: 'WITHDRAWAL', referenceId: withdrawal._id },
    );
    // Số tài khoản đầy đủ vẫn được lưu để Super Admin chuyển khoản.
    assert.equal((await WithdrawalRequest.findById(withdrawal._id).lean()).bank.accountNumber, BANK.accountNumber);
    await assertLedgerMatches(user, 200_000);
  });

  it('rút quá số dư trả 400 và không tạo yêu cầu, không trừ tiền', async () => {
    const user = await createUser({ balance: 60_000 });

    const response = await withdraw(user, 60_001);

    assert.deepEqual(
      { status: response.status, code: response.body.code },
      { status: 400, code: ERROR_CODES.WITHDRAW_INSUFFICIENT },
    );
    assert.equal(await balanceOf(user), 60_000);
    assert.equal(await WithdrawalRequest.countDocuments({ userId: user.id }), 0);
  });

  it('số tiền dưới 50.000đ, số lẻ hoặc không phải số đều bị từ chối với 400', async () => {
    const user = await createUser({ balance: 500_000 });

    for (const amount of [49_999, 50_000.5, '60000', -50_000, null]) {
      const response = await withdraw(user, amount);
      assert.deepEqual(
        { amount, status: response.status, code: response.body.code },
        { amount, status: 400, code: ERROR_CODES.WITHDRAW_INVALID_AMOUNT },
      );
    }
    assert.equal(await balanceOf(user), 500_000);
  });

  it('thông tin ngân hàng thiếu hoặc sai định dạng bị từ chối với 400', async () => {
    const user = await createUser({ balance: 500_000 });
    const invalid = [
      undefined,
      { ...BANK, name: '' },
      { ...BANK, accountNumber: '12ab34567' },
      { ...BANK, accountNumber: '12345' },
      { ...BANK, accountName: ' ' },
      { ...BANK, accountNumber: { $gt: '' } },
    ];

    for (const bank of invalid) {
      const response = await request('/withdrawals', { method: 'POST', as: user, body: { amount: 50_000, bank } });
      assert.deepEqual(
        { bank, status: response.status, code: response.body.code },
        { bank, status: 400, code: ERROR_CODES.WITHDRAW_INVALID_BANK },
      );
    }
    assert.equal(await WithdrawalRequest.countDocuments({ userId: user.id }), 0);
  });

  it('chưa đăng nhập thì trả 401', async () => {
    const response = await request('/withdrawals', { method: 'POST', body: { amount: 50_000, bank: BANK } });
    assert.equal(response.status, 401);
  });

  it('đã có một yêu cầu đang chờ thì yêu cầu thứ hai trả 409, tiền chỉ bị giữ một lần', async () => {
    const user = await createUser({ balance: 300_000 });

    assert.equal((await withdraw(user, 50_000)).status, 201);
    const second = await withdraw(user, 50_000);

    assert.deepEqual(
      { status: second.status, code: second.body.code },
      { status: 409, code: ERROR_CODES.WITHDRAW_PENDING_EXISTS },
    );
    assert.equal(await balanceOf(user), 250_000);
  });

  // Số dư đủ cho cả hai, nên chỉ index "một yêu cầu chờ mỗi người" chặn được yêu cầu thứ hai.
  it('hai yêu cầu gửi song song: chỉ một được tạo, ví không âm và sổ cái khớp số dư', async () => {
    const user = await createUser({ balance: 200_000 });

    const results = await Promise.all([withdraw(user, 70_000), withdraw(user, 70_000)]);

    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal(results.find((r) => r.status === 409).body.code, ERROR_CODES.WITHDRAW_PENDING_EXISTS);
    assert.equal(await WithdrawalRequest.countDocuments({ userId: user.id }), 1);
    assert.equal(await balanceOf(user), 130_000);
    await assertLedgerMatches(user, 200_000);
  });

  it('rút tiền song song với thanh toán vé bằng ví: chỉ một bên trừ được, ví không âm', async () => {
    const user = await createUser({ balance: 100_000 });
    const bookingId = new (require('mongoose').Types.ObjectId)();

    const [withdrawal, payment] = await Promise.allSettled([
      withdraw(user, 80_000),
      processPayment(user.id, 80_000, 'REGISTRATION', bookingId, `BOOKING-${bookingId}`),
    ]);

    const withdrew = withdrawal.value.status === 201;
    const paid = payment.status === 'fulfilled';
    assert.equal(withdrew !== paid, true, JSON.stringify({ withdrawal: withdrawal.value, payment: payment.reason?.message }));
    // Bên rút thua cuộc phải nhận đúng lỗi thiếu số dư, không phải lỗi khác (ví dụ 404 hay 500).
    assert.ok(withdrew || withdrawal.value.body.code === 'WITHDRAW_INSUFFICIENT', JSON.stringify(withdrawal.value));
    assert.equal(await balanceOf(user), 20_000);
    await assertLedgerMatches(user, 100_000);
  });
});

describe('Người dùng hủy yêu cầu và xem danh sách của mình', () => {
  const cancel = (user, id) => request(`/withdrawals/${id}/cancel`, { method: 'POST', as: user });
  const refundsOf = (id) => Ledger.countDocuments({ idempotencyKey: `withdraw-refund:${id}`, type: 'CREDIT' });

  it('hủy khi còn chờ thì hoàn đúng số tiền đã giữ bằng một CREDIT có khóa withdraw-refund', async () => {
    const user = await createUser({ balance: 150_000 });
    const { withdrawal } = (await withdraw(user, 100_000)).body;

    const response = await cancel(user, withdrawal._id);

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.withdrawal.status, 'CANCELLED');
    assert.equal(response.body.withdrawal.bank.accountNumber, '••••6789');
    assert.equal(response.body.balance, 150_000);
    assert.equal(await balanceOf(user), 150_000);
    assert.equal(await refundsOf(withdrawal._id), 1);
    await assertLedgerMatches(user, 150_000);
    // Hủy xong thì gửi được yêu cầu mới.
    assert.equal((await withdraw(user, 50_000)).status, 201);
  });

  it('hủy hai lần chỉ hoàn một lần, lần sau trả 409', async () => {
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 60_000)).body;

    assert.equal((await cancel(user, withdrawal._id)).status, 200);
    const again = await cancel(user, withdrawal._id);

    assert.deepEqual(
      { status: again.status, code: again.body.code },
      { status: 409, code: ERROR_CODES.WITHDRAW_ALREADY_DECIDED },
    );
    assert.equal(await refundsOf(withdrawal._id), 1);
    assert.equal(await balanceOf(user), 100_000);
  });

  it('bấm hủy hai lần song song cũng chỉ hoàn một lần', async () => {
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 60_000)).body;

    const results = await Promise.all([cancel(user, withdrawal._id), cancel(user, withdrawal._id)]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await refundsOf(withdrawal._id), 1);
    assert.equal(await balanceOf(user), 100_000);
    await assertLedgerMatches(user, 100_000);
  });

  it('không hủy được yêu cầu của người khác, id sai định dạng cũng chỉ trả 404', async () => {
    const owner = await createUser({ balance: 100_000 });
    const stranger = await createUser();
    const { withdrawal } = (await withdraw(owner, 60_000)).body;

    for (const [user, id] of [[stranger, withdrawal._id], [owner, 'not-an-id'], [owner, '0123456789abcdef01234567']]) {
      const response = await cancel(user, id);
      assert.deepEqual(
        { id, status: response.status, code: response.body.code },
        { id, status: 404, code: ERROR_CODES.WITHDRAW_NOT_FOUND },
      );
    }
    assert.equal((await WithdrawalRequest.findById(withdrawal._id).lean()).status, 'PENDING');
    assert.equal(await balanceOf(owner), 40_000);
  });

  it('GET /api/withdrawals chỉ trả yêu cầu của chính mình, mới nhất trước, số tài khoản bị che', async () => {
    const user = await createUser({ balance: 300_000 });
    const other = await createUser({ balance: 300_000 });
    const first = (await withdraw(user, 50_000)).body.withdrawal;
    await cancel(user, first._id);
    const second = (await withdraw(user, 70_000)).body.withdrawal;
    await withdraw(other, 90_000);

    const response = await request('/withdrawals', { as: user });

    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.withdrawals.map((item) => [item._id, item.status, item.amount]),
      [[second._id, 'PENDING', 70_000], [first._id, 'CANCELLED', 50_000]],
    );
    assert.equal(JSON.stringify(response.body).includes(BANK.accountNumber), false);
    assert.equal(response.body.minAmount, 50_000);
  });
});
