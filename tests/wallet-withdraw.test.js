// P26 · Rút tiền ví: model yêu cầu rút, giữ tiền khi tạo, hủy, Super Admin duyệt hoặc từ chối, và biên lai.
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-withdraw-test-secret';
// Bộ giới hạn tần suất đếm theo tài khoản, mỗi test dùng tài khoản mới; 40 lần/phút đủ cho mọi test trừ test giới hạn.
const RATE_LIMIT = 40;
process.env.WITHDRAW_RATE_LIMIT = String(RATE_LIMIT);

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

  it('tự hủy chỉ ghi giờ hủy, không ghi người dùng vào ô người duyệt', async () => {
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 60_000)).body;

    await cancel(user, withdrawal._id);

    const saved = await WithdrawalRequest.findById(withdrawal._id).lean();
    assert.equal(saved.decidedBy, undefined);
    assert.ok(saved.decidedAt instanceof Date);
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

describe('Super Admin nhận xử lý, rồi đánh dấu đã chuyển hoặc từ chối', () => {
  const claim = (admin, id) => request(`/withdrawals/admin/${id}/claim`, { method: 'POST', as: admin });
  const markPaid = (admin, id, transferRef = `FT${id}`) =>
    request(`/withdrawals/admin/${id}/paid`, { method: 'POST', as: admin, body: { transferRef } });
  const reject = (admin, id, adminNote = 'Tên chủ tài khoản không khớp với hồ sơ.') =>
    request(`/withdrawals/admin/${id}/reject`, { method: 'POST', as: admin, body: { adminNote } });
  const cancel = (user, id) => request(`/withdrawals/${id}/cancel`, { method: 'POST', as: user });
  const refundsOf = (id) => Ledger.countDocuments({ idempotencyKey: `withdraw-refund:${id}` });
  const statusOf = async (id) => (await WithdrawalRequest.findById(id).lean()).status;
  const codeOf = (response) => ({ status: response.status, code: response.body?.code });

  it('chỉ Super Admin gọi được các API quản trị; người thường nhận 403, chưa đăng nhập nhận 401', async () => {
    const runner = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(runner, 50_000)).body;
    const organizer = await createUser({ role: 'ORGANIZER' });

    for (const caller of [runner, organizer]) {
      assert.equal((await request('/withdrawals/admin', { as: caller })).status, 403);
      assert.equal((await claim(caller, withdrawal._id)).status, 403);
      assert.equal((await markPaid(caller, withdrawal._id)).status, 403);
      assert.equal((await reject(caller, withdrawal._id)).status, 403);
    }
    assert.equal((await request('/withdrawals/admin')).status, 401);
    assert.equal(await statusOf(withdrawal._id), 'PENDING');
  });

  it('hàng chờ của Super Admin có tên người rút và trạng thái tài khoản, lọc được theo trạng thái', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 200_000, fullName: 'Trần Thị Rút' });
    const { withdrawal } = (await withdraw(user, 60_000)).body;

    const pending = await request('/withdrawals/admin?status=PENDING', { as: admin });
    const item = pending.body.withdrawals.find((entry) => entry._id === withdrawal._id);

    assert.equal(pending.status, 200);
    assert.ok(pending.body.withdrawals.every((entry) => entry.status === 'PENDING'));
    assert.deepEqual({ name: item.userId.fullName, status: item.userId.status }, { name: 'Trần Thị Rút', status: 'ACTIVE' });
    assert.equal((await request('/withdrawals/admin?status=PROCESSING', { as: admin })).status, 200);

    const bad = await request('/withdrawals/admin?status=DONE', { as: admin });
    assert.deepEqual(codeOf(bad), { status: 400, code: 'INVALID_QUERY' });
  });

  it('nhận xử lý thì người dùng không hủy được nữa: admin đã chuyển khoản tay thì tiền không quay về ví (không trả hai lần)', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 500_000 });
    const { withdrawal } = (await withdraw(user, 500_000)).body;

    const claimed = await claim(admin, withdrawal._id);
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    assert.equal(claimed.body.withdrawal.status, 'PROCESSING');
    const saved = await WithdrawalRequest.findById(withdrawal._id).lean();
    assert.deepEqual({ claimedBy: String(saved.claimedBy), hasClaimedAt: saved.claimedAt instanceof Date }, { claimedBy: admin.id, hasClaimedAt: true });

    // Admin đang chuyển khoản trong app ngân hàng; người dùng bấm hủy đúng lúc đó.
    const late = await cancel(user, withdrawal._id);
    assert.deepEqual(codeOf(late), { status: 409, code: 'WITHDRAW_PROCESSING' });
    // Người dùng thấy yêu cầu đang được chuyển.
    assert.equal((await request('/withdrawals', { as: user })).body.withdrawals[0].status, 'PROCESSING');

    assert.equal((await markPaid(admin, withdrawal._id)).status, 200);
    assert.equal(await balanceOf(user), 0);
    assert.equal(await refundsOf(withdrawal._id), 0);
    await assertLedgerMatches(user, 500_000);
  });

  it('chưa nhận xử lý thì không bấm "Đã chuyển" được', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 60_000)).body;

    assert.deepEqual(codeOf(await markPaid(admin, withdrawal._id)), { status: 409, code: 'WITHDRAW_NOT_CLAIMED' });
    assert.equal(await statusOf(withdrawal._id), 'PENDING');
  });

  it('"Đã chuyển" bắt buộc mã giao dịch, lưu ai bấm và lúc nào, không động tới tiền đã giữ', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 200_000 });
    const { withdrawal } = (await withdraw(user, 80_000)).body;
    await claim(admin, withdrawal._id);

    for (const transferRef of ['', '  ', 'ab', { $ne: null }]) {
      assert.deepEqual(
        { transferRef, ...codeOf(await markPaid(admin, withdrawal._id, transferRef)) },
        { transferRef, status: 400, code: 'WITHDRAW_TRANSFER_REF_REQUIRED' },
      );
    }
    const paid = await markPaid(admin, withdrawal._id, '  FT26335123456 ');

    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    const saved = await WithdrawalRequest.findById(withdrawal._id).lean();
    assert.deepEqual(
      { status: saved.status, transferRef: saved.transferRef, decidedBy: String(saved.decidedBy) },
      { status: 'PAID', transferRef: 'FT26335123456', decidedBy: admin.id },
    );
    assert.ok(saved.decidedAt instanceof Date);
    assert.equal(await balanceOf(user), 120_000);
    assert.equal(await refundsOf(withdrawal._id), 0);
    await assertLedgerMatches(user, 200_000);
  });

  it('từ chối được khi đang chờ hoặc đã nhận xử lý, bắt buộc lý do, hoàn tiền và người dùng thấy lý do', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 200_000 });
    const { withdrawal } = (await withdraw(user, 80_000)).body;

    assert.deepEqual(codeOf(await reject(admin, withdrawal._id, ' ')), { status: 400, code: 'WITHDRAW_NOTE_REQUIRED' });
    assert.equal((await reject(admin, withdrawal._id)).status, 200);
    assert.equal(await balanceOf(user), 200_000);
    const mine = (await request('/withdrawals', { as: user })).body.withdrawals[0];
    assert.deepEqual({ status: mine.status, adminNote: mine.adminNote }, { status: 'REJECTED', adminNote: 'Tên chủ tài khoản không khớp với hồ sơ.' });

    // Nhận xử lý rồi mới phát hiện sai tài khoản: vẫn từ chối được, tiền về ví.
    const second = (await withdraw(user, 90_000)).body.withdrawal;
    await claim(admin, second._id);
    assert.equal((await reject(admin, second._id, 'Ngân hàng báo sai số tài khoản.')).status, 200);
    assert.equal(await balanceOf(user), 200_000);
    assert.equal(await refundsOf(second._id), 1);
    await assertLedgerMatches(user, 200_000);
  });

  it('một yêu cầu không được quyết định hai lần, không nhận xử lý hai lần', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const other = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 300_000 });
    const paidOne = (await withdraw(user, 50_000)).body.withdrawal;
    assert.equal((await claim(admin, paidOne._id)).status, 200);
    assert.deepEqual(codeOf(await claim(other, paidOne._id)), { status: 409, code: ERROR_CODES.WITHDRAW_ALREADY_DECIDED });
    assert.equal((await markPaid(admin, paidOne._id, 'FT-LAN-DAU')).status, 200);

    for (const again of [() => claim(admin, paidOne._id), () => markPaid(admin, paidOne._id, 'FT-KHAC-999'), () => reject(admin, paidOne._id), () => cancel(user, paidOne._id)]) {
      assert.deepEqual(codeOf(await again()), { status: 409, code: ERROR_CODES.WITHDRAW_ALREADY_DECIDED });
    }
    const rejectedOne = (await withdraw(user, 50_000)).body.withdrawal;
    assert.equal((await reject(admin, rejectedOne._id)).status, 200);
    assert.equal((await claim(admin, rejectedOne._id)).status, 409);
    assert.equal((await markPaid(admin, rejectedOne._id)).status, 409);

    assert.equal((await WithdrawalRequest.findById(paidOne._id).lean()).transferRef, 'FT-LAN-DAU');
    assert.equal(await balanceOf(user), 250_000);
    await assertLedgerMatches(user, 300_000);
  });

  it('người dùng hủy đúng lúc admin bấm nhận xử lý: chỉ một bên thắng, tiền khớp với bên thắng', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    for (let round = 0; round < 6; round += 1) {
      const user = await createUser({ balance: 100_000 });
      const { withdrawal } = (await withdraw(user, 70_000)).body;

      const [cancelled, claimed] = await Promise.all([cancel(user, withdrawal._id), claim(admin, withdrawal._id)]);

      assert.deepEqual([cancelled.status, claimed.status].sort(), [200, 409]);
      const status = await statusOf(withdrawal._id);
      assert.equal(status, cancelled.status === 200 ? 'CANCELLED' : 'PROCESSING');
      assert.equal(await balanceOf(user), status === 'CANCELLED' ? 100_000 : 30_000);
      await assertLedgerMatches(user, 100_000);
    }
  });

  it('bấm "Đã chuyển" và "Từ chối" cùng lúc: chỉ một quyết định thắng, tiền khớp với quyết định đó', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 70_000)).body;
    await claim(admin, withdrawal._id);

    const results = await Promise.all([markPaid(admin, withdrawal._id), reject(admin, withdrawal._id)]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const status = await statusOf(withdrawal._id);
    assert.equal(await balanceOf(user), status === 'PAID' ? 30_000 : 100_000);
    assert.equal(await refundsOf(withdrawal._id), status === 'PAID' ? 0 : 1);
    await assertLedgerMatches(user, 100_000);
  });

  it('người dùng hủy đúng lúc admin từ chối: chỉ hoàn một lần', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 70_000)).body;

    const results = await Promise.all([cancel(user, withdrawal._id), reject(admin, withdrawal._id)]);

    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await refundsOf(withdrawal._id), 1);
    assert.equal(await balanceOf(user), 100_000);
    await assertLedgerMatches(user, 100_000);
  });

  it('yêu cầu đang chuyển chỉ người đã nhận xử lý mới quyết định được và mới thấy đủ số tài khoản', async () => {
    const claimer = await createUser({ role: 'SUPER_ADMIN' });
    const other = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 70_000)).body;
    await claim(claimer, withdrawal._id);

    // Admin khác từ chối lúc người nhận đang chuyển khoản thì nền tảng sẽ hoàn tiền cho khoản đã chuyển đi.
    assert.deepEqual(codeOf(await reject(other, withdrawal._id)), { status: 403, code: 'WITHDRAW_CLAIMED_BY_OTHER' });
    assert.deepEqual(codeOf(await markPaid(other, withdrawal._id)), { status: 403, code: 'WITHDRAW_CLAIMED_BY_OTHER' });
    const numberSeenBy = async (admin) =>
      (await request('/withdrawals/admin?status=PROCESSING', { as: admin })).body.withdrawals.find((item) => item._id === withdrawal._id).bank.accountNumber;
    assert.equal(await numberSeenBy(claimer), BANK.accountNumber);
    assert.equal(await numberSeenBy(other), '••••6789');

    assert.equal((await markPaid(claimer, withdrawal._id)).status, 200);
    assert.equal(await refundsOf(withdrawal._id), 0);
    await assertLedgerMatches(user, 100_000);
  });

  it('đang có yêu cầu được nhận xử lý thì chưa gửi được yêu cầu mới', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 300_000 });
    const { withdrawal } = (await withdraw(user, 60_000)).body;
    await claim(admin, withdrawal._id);

    assert.deepEqual(codeOf(await withdraw(user, 60_000)), { status: 409, code: 'WITHDRAW_PENDING_EXISTS' });
    assert.equal(await balanceOf(user), 240_000);
  });

  it('tài khoản bị khóa hoặc ví bị tạm khóa trước khi nhận xử lý: không nhận được, chỉ từ chối để tiền về ví; hàng chờ báo payoutBlocked', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const User = require('../src/backend/models/User');
    const banned = await createUser({ balance: 100_000 });
    const suspended = await createUser({ balance: 100_000 });
    const lockedLater = await createUser({ balance: 100_000 });
    const first = (await withdraw(banned, 70_000)).body.withdrawal;
    const second = (await withdraw(suspended, 70_000)).body.withdrawal;
    const third = (await withdraw(lockedLater, 70_000)).body.withdrawal;
    await User.updateOne({ _id: banned.id }, { $set: { status: 'BANNED' } });
    await Wallet.updateOne({ userId: suspended.id }, { $set: { status: 'SUSPENDED' } });

    assert.deepEqual(codeOf(await claim(admin, first._id)), { status: 409, code: 'WITHDRAW_ACCOUNT_LOCKED' });
    assert.deepEqual(codeOf(await claim(admin, second._id)), { status: 409, code: 'WITHDRAW_ACCOUNT_LOCKED' });
    // Khóa sau khi admin đã nhận xử lý: tiền có thể đã ra khỏi ngân hàng, nên "Đã chuyển" vẫn phải ghi nhận được.
    // Nếu chặn, admin chỉ còn "Từ chối" và nền tảng hoàn tiền cho khoản đã chuyển đi, tức là trả hai lần.
    assert.equal((await claim(admin, third._id)).status, 200);
    await User.updateOne({ _id: lockedLater.id }, { $set: { status: 'BANNED' } });
    assert.equal((await markPaid(admin, third._id)).status, 200);
    assert.equal(await balanceOf(lockedLater), 30_000);

    const queue = (await request('/withdrawals/admin?status=PENDING', { as: admin })).body.withdrawals;
    const blockedOf = (id) => queue.find((item) => item._id === id).payoutBlocked;
    assert.deepEqual([blockedOf(first._id), blockedOf(second._id)], [true, true]);
    assert.equal(queue.find((item) => item._id === first._id).userId.status, 'BANNED');

    for (const [user, item] of [[banned, first], [suspended, second]]) {
      assert.equal((await reject(admin, item._id, 'Tài khoản đang bị khóa.')).status, 200);
      assert.equal(await balanceOf(user), 100_000);
    }
    const open = await createUser({ balance: 100_000 });
    const fine = (await withdraw(open, 50_000)).body.withdrawal;
    const fresh = (await request('/withdrawals/admin?status=PENDING', { as: admin })).body.withdrawals;
    assert.equal(fresh.find((item) => item._id === fine._id).payoutBlocked, false);
  });

  it('ví bị tạm khóa sau khi gửi yêu cầu: vẫn tự hủy được và tiền đang giữ về lại ví', async () => {
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 70_000)).body;
    await Wallet.updateOne({ userId: user.id }, { $set: { status: 'SUSPENDED' } });

    assert.equal((await cancel(user, withdrawal._id)).status, 200);
    assert.equal(await balanceOf(user), 100_000);
    // Ví vẫn bị khóa: hoàn tiền không tự mở khóa ví.
    assert.equal((await Wallet.findOne({ userId: user.id }).lean()).status, 'SUSPENDED');
    await assertLedgerMatches(user, 100_000);
  });

  it('Super Admin không tự nhận xử lý hay tự duyệt yêu cầu rút của chính mình', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN', balance: 100_000 });
    const { withdrawal } = (await withdraw(admin, 50_000)).body;

    for (const action of [() => claim(admin, withdrawal._id), () => markPaid(admin, withdrawal._id), () => reject(admin, withdrawal._id)]) {
      assert.deepEqual(codeOf(await action()), { status: 403, code: 'WITHDRAW_SELF_DECISION' });
    }
    assert.equal(await statusOf(withdrawal._id), 'PENDING');
  });
});

describe('Giới hạn tần suất gửi yêu cầu rút', () => {
  it('một tài khoản gửi quá ngưỡng trong một phút thì nhận 429, tài khoản khác không bị ảnh hưởng', async () => {
    const spammer = await createUser({ balance: 100_000 });
    const other = await createUser({ balance: 100_000 });

    for (let attempt = 1; attempt <= RATE_LIMIT; attempt += 1) {
      assert.equal((await withdraw(spammer, 1)).status, 400);
    }
    const blocked = await withdraw(spammer, 60_000);
    const blockedCancel = await request('/withdrawals/0123456789abcdef01234567/cancel', { method: 'POST', as: spammer });

    assert.equal(blocked.status, 429);
    assert.equal(blockedCancel.status, 429);
    assert.equal(await WithdrawalRequest.countDocuments({ userId: spammer.id }), 0);
    assert.equal((await withdraw(other, 60_000)).status, 201);
    // Xem danh sách (GET) không bị tính vào giới hạn.
    assert.equal((await request('/withdrawals', { as: spammer })).status, 200);
  });
});

describe('Biên lai: GET /api/wallet/receipts/:kind/:id', () => {
  const Event = require('../src/backend/models/Event');
  const EventCategory = require('../src/backend/models/EventCategory');
  const Booking = require('../src/backend/models/Booking');
  const Registration = require('../src/backend/models/Registration');
  const PaymentRequest = require('../src/backend/models/PaymentRequest');
  let sequence = 0;
  const receipt = (user, kind, id) => request(`/wallet/receipts/${kind}/${id}`, user ? { as: user } : {});

  // Mã giao dịch ngân hàng có index unique nên mỗi đơn mẫu dùng mã riêng FT-<mã đơn>.
  // Một đơn vé đã trả bằng chuyển khoản, SePay tự xác nhận: giá vé 500.000đ, hai dịch vụ thêm, giảm 20.000đ bằng RunPoints.
  async function paidBooking(user, { status = 'PAID', paymentMethod = 'VIETQR' } = {}) {
    sequence += 1;
    const event = await Event.create({
      slug: `giai-bien-lai-${sequence}`, name: 'Giải Bán Đảo Sơn Trà', status: 'REGISTRATION_OPEN', location: { city: 'Đà Nẵng', venue: 'Bãi Bụt' },
      dateInfo: { raceDate: new Date('2030-05-01T00:00:00Z'), registrationStart: new Date('2030-01-01T00:00:00Z'), registrationEnd: new Date('2030-04-01T00:00:00Z') },
    });
    const category = await EventCategory.create({ eventId: event._id, code: '21K', name: 'Bán marathon 21 km', distance: 21, price: 500_000, quotaTotal: 100 });
    const booking = await Booking.create({
      orderCode: `RUNBIENLAI${sequence}`, userId: user.id, eventId: event._id, categoryId: category._id,
      runnerInfo: { fullName: 'Lê Thị Chạy', email: 'chay@test.local', phone: '0905000111' },
      addons: { photoPackage: true, pastaParty: true },
      price: 500_000, totalAmount: 750_000, pointsDiscount: 20_000, finalAmount: 730_000,
      paymentMethod, status, expiresAt: new Date(Date.now() + 600_000),
      bankSnapshot: { bankBin: '970422', bankName: 'MBBank', accountNo: '999988887777', accountName: 'BTC SON TRA' },
    });
    if (status === 'PAID') {
      await Registration.create({
        userId: user.id, eventId: event._id, categoryId: category._id, bibNumber: `21K-${sequence}`, qrToken: `qr-bi-mat-bien-lai-${sequence}`,
        runnerProfile: { fullName: 'Lê Thị Chạy', email: 'chay@test.local', phone: '0905000111' },
        payment: { bookingId: booking._id, transactionId: `FT-${booking.orderCode}`, paymentMethod, paidAmount: 730_000 },
      });
      await PaymentRequest.create({
        userId: user.id, bookingId: booking._id, kind: 'BOOKING', amount: 730_000, status: 'APPROVED',
        requestKey: `BOOKING-${booking._id}`, bankReference: `FT-${booking.orderCode}`, confirmationSource: 'SEPAY', reviewedAt: new Date(),
      });
    }
    return booking;
  }

  async function topup(user, status = 'APPROVED') {
    sequence += 1;
    const approved = status === 'APPROVED'
      ? { bankReference: `FT26335TOPUP${sequence}`, receivedAmount: 200_000, reviewedAt: new Date('2026-12-01T03:00:00Z'), confirmationSource: 'MANUAL' }
      : {};
    return PaymentRequest.create({
      userId: user.id, kind: 'TOPUP', amount: 200_000, status, requestKey: `TOPUP-${user.id}-bien-lai-${sequence}`,
      transferCode: `NAPBL${String(sequence).padStart(6, '2')}`, ...approved,
    });
  }

  it('chủ đơn xem được biên lai đơn vé với đủ giải, cự ly, dịch vụ thêm, giảm giá RunPoints và mã giao dịch SePay', async () => {
    const user = await createUser({ fullName: 'Lê Thị Chạy' });
    const booking = await paidBooking(user);

    const response = await receipt(user, 'booking', booking._id);

    assert.equal(response.status, 200, JSON.stringify(response.body));
    const { receipt: body } = response.body;
    assert.equal(body.kind, 'booking');
    assert.equal(body.receiptNo, `BL-${booking.orderCode}`);
    assert.deepEqual(body.buyer, { fullName: 'Lê Thị Chạy', email: user.email });
    assert.deepEqual(
      { event: body.event.name, city: body.event.city, category: body.category.name, runner: body.runnerName },
      { event: 'Giải Bán Đảo Sơn Trà', city: 'Đà Nẵng', category: 'Bán marathon 21 km', runner: 'Lê Thị Chạy' },
    );
    assert.deepEqual(body.lines, [
      { label: 'Vé Bán marathon 21 km · Giải Bán Đảo Sơn Trà', amount: 500_000 },
      { label: 'Dịch vụ thêm: Gói ảnh, Pasta party', amount: 250_000 },
    ]);
    assert.deepEqual(
      { subtotal: body.subtotal, pointsDiscount: body.pointsDiscount, total: body.total },
      { subtotal: 750_000, pointsDiscount: 20_000, total: 730_000 },
    );
    assert.deepEqual(
      { method: body.paymentMethod, ref: body.bankReference, source: body.confirmationSource },
      { method: 'VIETQR', ref: `FT-${booking.orderCode}`, source: 'SEPAY' },
    );
    assert.ok(body.issuedAt);
    // Biên lai không mang theo mã QR vé hay tài khoản nhận tiền của ban tổ chức.
    for (const secret of ['qr-bi-mat-bien-lai', '999988887777', 'bankSnapshot', 'qrToken']) {
      assert.equal(JSON.stringify(response.body).includes(secret), false, secret);
    }
  });

  it('đơn trả bằng ví thì không có mã giao dịch ngân hàng', async () => {
    const user = await createUser();
    const booking = await paidBooking(user, { paymentMethod: 'WALLET' });
    await PaymentRequest.deleteMany({ bookingId: booking._id });

    const { body } = await receipt(user, 'booking', booking._id);

    assert.deepEqual(
      { method: body.receipt?.paymentMethod, ref: body.receipt?.bankReference },
      { method: 'WALLET', ref: null },
    );
  });

  it('chủ lệnh nạp xem được biên lai nạp ví đã duyệt', async () => {
    const user = await createUser();
    const payment = await topup(user);

    const response = await receipt(user, 'topup', payment._id);

    assert.equal(response.status, 200, JSON.stringify(response.body));
    const { receipt: body } = response.body;
    assert.deepEqual(
      { kind: body.kind, receiptNo: body.receiptNo, total: body.total, ref: body.bankReference, method: body.paymentMethod },
      { kind: 'topup', receiptNo: `BL-${payment.transferCode}`, total: 200_000, ref: payment.bankReference, method: 'BANK_TRANSFER' },
    );
    assert.deepEqual(body.lines, [{ label: `Nạp tiền vào ví RunFurther · mã ${payment.transferCode}`, amount: 200_000 }]);
    assert.equal(body.issuedAt, '2026-12-01T03:00:00.000Z');
  });

  it('người khác, đơn chưa trả, lệnh nạp chưa duyệt, loại lạ hay id sai đều trả 404; chưa đăng nhập trả 401', async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const booking = await paidBooking(owner);
    const holding = await paidBooking(owner, { status: 'HOLD' });
    const approved = await topup(owner);
    const pending = await topup(owner, 'PENDING');

    const cases = [
      [stranger, 'booking', booking._id],
      [stranger, 'topup', approved._id],
      [owner, 'booking', holding._id],
      [owner, 'topup', pending._id],
      [owner, 'topup', booking._id],
      [owner, 'invoice', booking._id],
      [owner, 'booking', 'not-an-id'],
    ];
    for (const [user, kind, id] of cases) {
      const response = await receipt(user, kind, id);
      assert.deepEqual(
        { kind, id: String(id), status: response.status, code: response.body?.code },
        { kind, id: String(id), status: 404, code: 'RECEIPT_NOT_FOUND' },
      );
    }
    assert.equal((await receipt(null, 'booking', booking._id)).status, 401);
  });

  it('Vé của tôi chỉ bật lối vào biên lai khi đơn gốc của vé là của chính người xem (vé mua lại trên marketplace thì không)', async () => {
    const seller = await createUser();
    const buyer = await createUser();
    const sold = await paidBooking(seller);
    const kept = await paidBooking(seller);
    // Chuyển nhượng BIB đổi chủ vé sang người mua, còn đơn gốc vẫn của người bán (marketplaceController.buyListing).
    await Registration.updateOne({ 'payment.bookingId': sold._id }, { $set: { userId: buyer.id } });

    const buyerTickets = (await request('/registrations/me', { as: buyer })).body.registrations;
    const sellerTickets = (await request('/registrations/me', { as: seller })).body.registrations;

    assert.deepEqual(buyerTickets.map((ticket) => ticket.receiptAvailable), [false]);
    assert.deepEqual(
      sellerTickets.map((ticket) => [String(ticket.payment.bookingId), ticket.receiptAvailable]),
      [[String(kept._id), true]],
    );
    assert.equal((await receipt(buyer, 'booking', sold._id)).status, 404);
  });

  it('vé mua lại trên marketplace không lộ mã giao dịch ngân hàng của người bán; giá đã trả vẫn còn để tính giá bán lại', async () => {
    const seller = await createUser();
    const buyer = await createUser();
    const sold = await paidBooking(seller);
    await Registration.updateOne({ 'payment.bookingId': sold._id }, { $set: { userId: buyer.id } });
    const kept = await paidBooking(seller);

    const [bought] = (await request('/registrations/me', { as: buyer })).body.registrations;
    const [own] = (await request('/registrations/me', { as: seller })).body.registrations;

    assert.equal(bought.payment.transactionId, undefined);
    assert.equal(JSON.stringify(bought).includes(`FT-${sold.orderCode}`), false);
    assert.equal(bought.payment.paidAmount, 730_000);
    // Vé của chính mình vẫn giữ nguyên thông tin thanh toán.
    assert.equal(own.payment.transactionId, `FT-${kept.orderCode}`);

    // Xem chi tiết một vé (trang chứng nhận dùng API này) cũng che như danh sách.
    const detail = (await request(`/registrations/${bought._id}`, { as: buyer })).body.registration;
    assert.equal(detail.payment.transactionId, undefined);
    assert.equal(detail.receiptAvailable, false);
    const ownDetail = (await request(`/registrations/${own._id}`, { as: seller })).body.registration;
    assert.deepEqual({ ref: ownDetail.payment.transactionId, receipt: ownDetail.receiptAvailable }, { ref: `FT-${kept.orderCode}`, receipt: true });
  });
});

describe('Gia cố dữ liệu ngân hàng và mã giao dịch', () => {
  const claim = (admin, id) => request(`/withdrawals/admin/${id}/claim`, { method: 'POST', as: admin });
  const markPaid = (admin, id, transferRef) =>
    request(`/withdrawals/admin/${id}/paid`, { method: 'POST', as: admin, body: { transferRef } });
  const adminList = async (admin, status) => (await request(`/withdrawals/admin?status=${status}`, { as: admin })).body.withdrawals;

  it('một mã giao dịch ngân hàng chỉ dùng được cho một yêu cầu "Đã chuyển"', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const first = await createUser({ balance: 100_000 });
    const second = await createUser({ balance: 100_000 });
    const a = (await withdraw(first, 50_000)).body.withdrawal;
    const b = (await withdraw(second, 50_000)).body.withdrawal;
    await claim(admin, a._id);
    await claim(admin, b._id);

    assert.equal((await markPaid(admin, a._id, 'FT26336000777')).status, 200);
    // Mã viết thường vẫn là cùng một giao dịch.
    const reused = await markPaid(admin, b._id, ' ft26336000777 ');

    assert.deepEqual({ status: reused.status, code: reused.body.code }, { status: 409, code: 'WITHDRAW_TRANSFER_REF_USED' });
    assert.equal((await WithdrawalRequest.findById(b._id).lean()).status, 'PROCESSING');
    assert.equal((await markPaid(admin, b._id, 'FT26336000778')).status, 200);
  });

  it('hai yêu cầu bấm "Đã chuyển" song song với cùng một mã giao dịch: chỉ một được nhận, bên kia nhận 409 chứ không phải 500', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    for (let round = 0; round < 4; round += 1) {
      const items = [];
      for (let index = 0; index < 2; index += 1) {
        const user = await createUser({ balance: 100_000 });
        const { withdrawal } = (await withdraw(user, 50_000)).body;
        await claim(admin, withdrawal._id);
        items.push(withdrawal);
      }
      const ref = `FT-SONG-SONG-${round}-${items[0]._id}`;

      const results = await Promise.all(items.map((item) => markPaid(admin, item._id, ref)));

      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], JSON.stringify(results.map((r) => r.body)));
      assert.equal(results.find((r) => r.status === 409).body.code, 'WITHDRAW_TRANSFER_REF_USED');
      assert.equal(await WithdrawalRequest.countDocuments({ transferRef: ref }), 1);
    }
  });

  it('Super Admin chỉ thấy đủ số tài khoản khi yêu cầu đang được chuyển; lúc chờ và khi đã xong thì bị che', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 50_000)).body;
    const find = (items) => items.find((item) => item._id === withdrawal._id);

    assert.equal(find(await adminList(admin, 'PENDING')).bank.accountNumber, '••••6789');
    const claimed = await claim(admin, withdrawal._id);
    assert.equal(claimed.body.withdrawal.bank.accountNumber, BANK.accountNumber);
    assert.equal(find(await adminList(admin, 'PROCESSING')).bank.accountNumber, BANK.accountNumber);
    await markPaid(admin, withdrawal._id, `FT-CHE-${withdrawal._id}`);
    assert.equal(find(await adminList(admin, 'PAID')).bank.accountNumber, '••••6789');
  });

  it('số tài khoản ngắn chỉ lộ 2 số cuối, số từ 10 chữ số trở lên lộ 4 số cuối', async () => {
    const user = await createUser({ balance: 300_000 });

    const short = await withdraw(user, 50_000, { ...BANK, accountNumber: '123456' });

    assert.equal(short.status, 201, JSON.stringify(short.body));
    assert.equal(short.body.withdrawal.bank.accountNumber, '••••56');
    assert.equal(JSON.stringify(short.body).includes('3456'), false);
  });

  it('bỏ ký tự điều khiển, ký tự vô hình và ký tự đảo chiều chữ khỏi tên ngân hàng và tên chủ tài khoản', async () => {
    const user = await createUser({ balance: 300_000 });

    const created = await withdraw(user, 50_000, { name: 'Vietcom​bank', accountNumber: '0123456789', accountName: 'NGUYEN‮ VAN\u0007 A﻿' });

    assert.equal(created.status, 201, JSON.stringify(created.body));
    const saved = await WithdrawalRequest.findById(created.body.withdrawal._id).lean();
    assert.deepEqual({ name: saved.bank.name, accountName: saved.bank.accountName }, { name: 'Vietcombank', accountName: 'NGUYEN VAN A' });
    // Chỉ còn ký tự vô hình thì coi như bỏ trống.
    const empty = await withdraw(await createUser({ balance: 300_000 }), 50_000, { ...BANK, accountName: '​‮​' });
    assert.deepEqual({ status: empty.status, code: empty.body.code }, { status: 400, code: 'WITHDRAW_INVALID_BANK' });
  });

  it('phản hồi "Từ chối" không trả số tài khoản đầy đủ (admin từ chối có thể chưa từng nhận xử lý)', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const user = await createUser({ balance: 100_000 });
    const { withdrawal } = (await withdraw(user, 50_000)).body;

    const rejected = await request(`/withdrawals/admin/${withdrawal._id}/reject`, { method: 'POST', as: admin, body: { adminNote: 'Sai tên chủ tài khoản.' } });

    assert.equal(rejected.status, 200);
    assert.equal(JSON.stringify(rejected.body).includes(BANK.accountNumber), false);
    assert.equal(rejected.body.withdrawal.bank.accountNumber, '••••6789');
  });

  it('mã giao dịch bỏ khoảng trắng và ký tự vô hình trước khi so trùng', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const ids = [];
    for (let index = 0; index < 3; index += 1) {
      const user = await createUser({ balance: 100_000 });
      const { withdrawal } = (await withdraw(user, 50_000)).body;
      await claim(admin, withdrawal._id);
      ids.push(withdrawal._id);
    }

    assert.equal((await markPaid(admin, ids[0], 'FT 555 666')).status, 200);
    assert.equal((await WithdrawalRequest.findById(ids[0]).lean()).transferRef, 'FT555666');
    for (const [id, variant] of [[ids[1], 'ft555666'], [ids[2], 'FT​555 666']]) {
      const reused = await markPaid(admin, id, variant);
      assert.deepEqual({ variant, status: reused.status, code: reused.body.code }, { variant, status: 409, code: 'WITHDRAW_TRANSFER_REF_USED' });
    }
  });
});

describe('Thành tích của tôi không lộ thanh toán của người bán', () => {
  const Event = require('../src/backend/models/Event');
  const EventCategory = require('../src/backend/models/EventCategory');
  const Booking = require('../src/backend/models/Booking');
  const Registration = require('../src/backend/models/Registration');

  it('GET /api/registrations/achievements/me bỏ mã giao dịch của vé mua lại, giữ vé của chính mình', async () => {
    const seller = await createUser();
    const buyer = await createUser();
    const event = await Event.create({
      slug: 'giai-thanh-tich-ban-lai', name: 'Giải Thành Tích', status: 'REGISTRATION_OPEN', location: { city: 'Huế', venue: 'Kinh thành' },
      dateInfo: { raceDate: new Date('2030-06-01T00:00:00Z'), registrationStart: new Date('2030-01-01T00:00:00Z'), registrationEnd: new Date('2030-05-01T00:00:00Z') },
    });
    const category = await EventCategory.create({ eventId: event._id, code: '10K', name: '10 km', distance: 10, price: 300_000, quotaTotal: 50 });
    const ticket = async (owner, bookingOwner, ref) => {
      const booking = await Booking.create({
        orderCode: `RUNTHANHTICH${ref}`, userId: bookingOwner.id, eventId: event._id, categoryId: category._id,
        runnerInfo: { fullName: 'Người Chạy', email: 'chay@test.local', phone: '0905000222' },
        price: 300_000, totalAmount: 300_000, finalAmount: 300_000, status: 'PAID', expiresAt: new Date(),
      });
      await Registration.create({
        userId: owner.id, eventId: event._id, categoryId: category._id, bibNumber: `10K-${ref}`, qrToken: `qr-thanh-tich-${ref}`,
        runnerProfile: { fullName: 'Người Chạy', email: 'chay@test.local', phone: '0905000222' },
        payment: { bookingId: booking._id, transactionId: `FT-NGUOI-BAN-${ref}`, paymentMethod: 'VIETQR', paidAmount: 300_000 },
      });
    };
    await ticket(buyer, seller, 'A');
    await ticket(buyer, buyer, 'B');

    const response = await request('/registrations/achievements/me', { as: buyer });

    assert.equal(response.status, 200);
    assert.equal(JSON.stringify(response.body).includes('FT-NGUOI-BAN-A'), false);
    assert.equal(JSON.stringify(response.body).includes('FT-NGUOI-BAN-B'), true);
  });
});
