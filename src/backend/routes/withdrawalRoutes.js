// Rút tiền ví, mount tại /api/withdrawals. Để riêng file thay vì thêm vào adminRoutes.js (P19 cũng sửa file đó).
const express = require('express');
const { verifyUserToken } = require('../middlewares/authMiddleware');
const withdrawals = require('../controllers/withdrawalController');

const router = express.Router();

router.get('/', verifyUserToken, withdrawals.listMine);
router.post('/', verifyUserToken, withdrawals.create);
router.post('/:id/cancel', verifyUserToken, withdrawals.cancel);

module.exports = router;
