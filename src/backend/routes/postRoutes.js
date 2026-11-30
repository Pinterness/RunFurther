// /api/posts (P20): bài đăng cộng đồng. Mọi route cần đăng nhập, vì bài chỉ hiện với thành viên như hồ sơ cộng đồng.
// Giới hạn tốc độ đếm theo token (chatRateLimit), không theo IP, để cả phòng dùng chung wifi không chặn lẫn nhau;
// giới hạn nghiệp vụ (20 bài/ngày) đếm trong MongoDB ở postService.
const router = require('express').Router();
const { verifyUserToken } = require('../middlewares/authMiddleware');
const createChatRateLimit = require('../middlewares/chatRateLimit');
const posts = require('../controllers/postController');

const writes = createChatRateLimit({ max: 30 });

router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(createChatRateLimit());
router.use(verifyUserToken);
router.get('/', posts.feed);
router.post('/', writes, posts.create);
router.get('/by/:handle', posts.byHandle);
router.delete('/:id', writes, posts.remove);
router.put('/:id/like', writes, posts.like);
router.delete('/:id/like', writes, posts.unlike);
router.use(posts.errors);

module.exports = router;
