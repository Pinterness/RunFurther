const { createHash } = require('node:crypto');
const transaction = require('./transaction');
const TimingCommand = require('../models/TimingCommand');
const { assert } = require('../lib/errors');

const plain = value => JSON.parse(JSON.stringify(value));
async function timingCommand({ eventId, accountId, clientId, action, target, payload, Model = TimingCommand }, work) {
  const requestHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  function replay(receipt) {
    assert(String(receipt.accountId) === String(accountId) && receipt.action === action && receipt.target === target && receipt.requestHash === requestHash,
      409, 'Mã gửi lại đã được dùng cho một lệnh khác.', 'CLIENT_ID_CONFLICT');
    return { status: 200, body: receipt.response };
  }
  const filter = { eventId, clientId };
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction(async session => {
        const previous = await Model.findOne(filter).session(session).lean();
        if (previous) return replay(previous);
        const result = await work(session);
        // Giữ nguyên biên nhận dù súng/log đã đổi sau lần gửi mất phản hồi; không trả trạng thái mới thay thế nó.
        const body = plain(result.body);
        await Model.create([{ ...filter, accountId, action, target, requestHash, response: body }], { session });
        return { status: result.status, body };
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const previous = await Model.findOne(filter).lean();
      if (previous) return replay(previous);
      // Hai transaction có thể cùng khởi tạo guard/bộ đếm. Transaction thua phải đọc lại sau lần insert thắng.
      if (attempt >= 4 || !error.keyPattern?.eventId) throw error;
    }
  }
}
module.exports = { timingCommand, plain };
