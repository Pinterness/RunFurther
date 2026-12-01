// Rút tiền ví, mount tại /api/withdrawals. Để riêng file thay vì thêm vào adminRoutes.js (P19 cũng sửa file đó).
const express = require('express');
const { verifyUserToken, requireSuperAdmin } = require('../middlewares/authMiddleware');
const withdrawals = require('../controllers/withdrawalController');

const router = express.Router();
const superAdmin = [verifyUserToken, requireSuperAdmin];

// Super Admin: hàng chờ và quyết định. Khai báo trước các route có :id để "/admin" không bị hiểu là một id.
router.get('/admin', superAdmin, withdrawals.adminList);
router.post('/admin/:id/paid', superAdmin, withdrawals.adminMarkPaid);
router.post('/admin/:id/reject', superAdmin, withdrawals.adminReject);

// Người dùng: yêu cầu của chính mình.
router.get('/', verifyUserToken, withdrawals.listMine);
router.post('/', verifyUserToken, withdrawals.create);
router.post('/:id/cancel', verifyUserToken, withdrawals.cancel);

module.exports = router;
