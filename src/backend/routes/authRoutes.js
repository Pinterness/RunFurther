const express = require('express');
const { register, login, getCurrentUser, updateCurrentUser, changePassword, requestPasswordReset } = require('../controllers/authController');
const avatar = require('../controllers/avatarController');
const rateLimit = require('../middlewares/rateLimit');
const { verifyUserToken } = require('../middlewares/authMiddleware');

const router = express.Router();

router.post('/register', register);
router.post('/login', login);
router.get('/me', verifyUserToken, getCurrentUser);
router.patch('/me', verifyUserToken, updateCurrentUser);
router.put('/me/avatar/preset', verifyUserToken, avatar.choosePreset);
router.put('/me/avatar', verifyUserToken, avatar.confirmUpload);
router.delete('/me/avatar', verifyUserToken, avatar.removeOwnAvatar);
router.delete('/me/avatar/pending', verifyUserToken, avatar.removePendingUpload);
// Mỗi tài khoản 10 chữ ký mỗi giờ: đủ cho vài lần đổi ảnh, chặn việc xin chữ ký hàng loạt để đốt credit Cloudinary.
router.post('/me/avatar/signature', verifyUserToken, rateLimit(10, 60 * 60 * 1000, req => String(req.userId)), avatar.requestSignature);
// Mỗi tài khoản 5 lượt mỗi 15 phút: người cầm token lấy trộm không đoán được mật khẩu hiện tại bằng cách thử nhiều lần.
router.patch('/password', verifyUserToken, rateLimit(5, 15 * 60 * 1000, req => String(req.userId)), changePassword);
// Công khai nên chặn chặt hơn mức chung 30 lượt/phút của /api/auth: 5 lượt mỗi 15 phút mỗi IP.
router.post('/forgot-password', rateLimit(5, 15 * 60 * 1000), requestPasswordReset);

module.exports = router;
