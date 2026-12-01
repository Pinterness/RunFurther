// Rút tiền ví, mount tại /api/withdrawals. Để riêng file thay vì thêm vào adminRoutes.js (P19 cũng sửa file đó).
const express = require('express');
const { verifyUserToken, requireSuperAdmin } = require('../middlewares/authMiddleware');
const rateLimit = require('../middlewares/rateLimit');
const withdrawals = require('../controllers/withdrawalController');

const router = express.Router();
const superAdmin = [verifyUserToken, requireSuperAdmin];
// Lệnh POST của người dùng (tạo, hủy) bị giới hạn mặc định 10 lần mỗi phút, đếm theo tài khoản chứ không theo IP,
// nên nhiều người cùng mạng wifi không chặn lẫn nhau. Đặt sau verifyUserToken để đã có req.userId.
const userWrites = [
  verifyUserToken,
  rateLimit(Number(process.env.WITHDRAW_RATE_LIMIT) || 10, 60_000, (req) => req.userId),
];

// Super Admin: hàng chờ và quyết định. Khai báo trước các route có :id để "/admin" không bị hiểu là một id.
router.get('/admin', superAdmin, withdrawals.adminList);
router.post('/admin/:id/claim', superAdmin, withdrawals.adminClaim);
router.post('/admin/:id/paid', superAdmin, withdrawals.adminMarkPaid);
router.post('/admin/:id/reject', superAdmin, withdrawals.adminReject);

// Người dùng: yêu cầu của chính mình.
router.get('/', verifyUserToken, withdrawals.listMine);
router.post('/', userWrites, withdrawals.create);
router.post('/:id/cancel', userWrites, withdrawals.cancel);

module.exports = router;
