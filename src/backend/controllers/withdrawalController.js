// Lớp HTTP của rút tiền ví: đọc request, gọi withdrawalService, trả JSON. Nghiệp vụ nằm trong service.
const {
  WITHDRAW_LIMITS,
  createWithdrawal,
  cancelWithdrawal,
  listOwnWithdrawals,
  presentForOwner,
} = require('../services/withdrawalService');

async function create(req, res, next) {
  try {
    const { withdrawal, balance } = await createWithdrawal({
      userId: req.userId,
      amount: req.body?.amount,
      bank: req.body?.bank,
    });
    res.status(201).json({ withdrawal: presentForOwner(withdrawal), balance });
  } catch (error) {
    next(error);
  }
}

async function listMine(req, res, next) {
  try {
    res.json({ withdrawals: await listOwnWithdrawals(req.userId), minAmount: WITHDRAW_LIMITS.min });
  } catch (error) {
    next(error);
  }
}

async function cancel(req, res, next) {
  try {
    const { withdrawal, balance } = await cancelWithdrawal({ userId: req.userId, id: req.params.id });
    res.json({ withdrawal: presentForOwner(withdrawal), balance });
  } catch (error) {
    next(error);
  }
}

module.exports = { create, listMine, cancel };
