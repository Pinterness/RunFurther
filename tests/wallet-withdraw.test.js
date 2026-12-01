// P26 · Rút tiền ví: model yêu cầu rút, giữ tiền khi tạo, hủy, Super Admin duyệt hoặc từ chối, và biên lai.
// Chạy trên app Express thật và MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'isolated-withdraw-test-secret';
// Bộ giới hạn tần suất đếm theo tài khoản; test gọi nhiều lần nên nâng ngưỡng lên.
process.env.WITHDRAW_RATE_LIMIT = '1000';

const { app } = require('../src/backend/server');
const WithdrawalRequest = require('../src/backend/models/WithdrawalRequest');
const { createBackendHarness } = require('./helpers/backendHarness');

const harness = createBackendHarness({ app, dbName: 'runfurther_wallet_withdraw' });
const { createUser } = harness;

const BANK = { name: 'Vietcombank', accountNumber: '0123456789', accountName: 'NGUYEN VAN A' };

before(harness.start);
after(harness.stop);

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
