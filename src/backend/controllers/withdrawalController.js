// Lớp HTTP của rút tiền ví: đọc request, gọi withdrawalService, trả JSON. Nghiệp vụ nằm trong service.
const {
  WITHDRAW_LIMITS,
  createWithdrawal,
  cancelWithdrawal,
  listOwnWithdrawals,
  presentForOwner,
  maskBank,
  listForAdmin,
  claimWithdrawal,
  markWithdrawalPaid,
  rejectWithdrawal,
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

async function adminList(req, res, next) {
  try {
    res.json({ withdrawals: await listForAdmin(req.query.status, req.userId) });
  } catch (error) {
    next(error);
  }
}

async function adminClaim(req, res, next) {
  try {
    res.json({ withdrawal: await claimWithdrawal({ adminId: req.userId, id: req.params.id }) });
  } catch (error) {
    next(error);
  }
}

async function adminMarkPaid(req, res, next) {
  try {
    const withdrawal = await markWithdrawalPaid({
      adminId: req.userId,
      id: req.params.id,
      transferRef: req.body?.transferRef,
    });
    res.json({ withdrawal });
  } catch (error) {
    next(error);
  }
}

async function adminReject(req, res, next) {
  try {
    const { withdrawal } = await rejectWithdrawal({
      adminId: req.userId,
      id: req.params.id,
      adminNote: req.body?.adminNote,
    });
    // Admin từ chối có thể chưa từng nhận xử lý, nên không trả số tài khoản đầy đủ.
    res.json({ withdrawal: maskBank(withdrawal) });
  } catch (error) {
    next(error);
  }
}

module.exports = { create, listMine, cancel, adminList, adminClaim, adminMarkPaid, adminReject };
