// /api/posts (P20): bài đăng cộng đồng. Mọi route cần đăng nhập, vì bài chỉ hiện với thành viên như hồ sơ cộng đồng.
// Giới hạn tốc độ đếm theo token (chatRateLimit), không theo IP, để cả phòng dùng chung wifi không chặn lẫn nhau;
// giới hạn nghiệp vụ (20 bài/ngày) đếm trong MongoDB ở postService.
const router = require('express').Router();
const { verifyUserToken, requireSuperAdmin } = require('../middlewares/authMiddleware');
const createChatRateLimit = require('../middlewares/chatRateLimit');
const posts = require('../controllers/postController');

const writes = createChatRateLimit({ max: 30 });

router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(createChatRateLimit());
router.use(verifyUserToken);
router.get('/', posts.feed);
router.post('/', writes, require('../middlewares/contentImageBody').contentImageBody, posts.create);
router.get('/by/:handle', posts.byHandle);
// Theo dõi người chạy (P27).
router.get('/follows/:handle', posts.followState);
router.put('/follows/:handle', writes, posts.follow);
router.delete('/follows/:handle', writes, posts.unfollow);
router.delete('/:id', writes, posts.remove);
router.put('/:id/like', writes, posts.like);
router.delete('/:id/like', writes, posts.unlike);
router.post('/:id/report', writes, posts.report);
// Bình luận một cấp (P27).
router.get('/:id/comments', posts.comments);
router.post('/:id/comments', writes, posts.comment);
router.delete('/:id/comments/:cid', writes, posts.removeComment);
router.post('/:id/comments/:cid/report', writes, posts.reportComment);
// Hàng chờ báo cáo bài: chỉ Super Admin xem, xử lý và bỏ khóa (cùng kiểu /api/chat/admin/reports).
router.get('/admin/reports', requireSuperAdmin, posts.adminReports);
router.post('/admin/reports/:id/resolve', requireSuperAdmin, posts.resolveReport);
router.post('/admin/reports/:id/unlock', requireSuperAdmin, posts.unlock);
router.use(posts.errors);

module.exports = router;
