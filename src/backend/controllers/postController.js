// Route /api/posts chỉ đọc request và trả kết quả; mọi luật nằm trong postService.
const { handle } = require('../lib/asyncHandler');
const posts = require('../services/postService');

exports.feed = handle(async (req, res) => {
  res.json(await posts.listFeed(req.userId, { cursor: req.query.cursor }));
});

exports.byHandle = handle(async (req, res) => {
  res.json(await posts.listByHandle(req.userId, req.params.handle, { cursor: req.query.cursor }));
});

exports.create = handle(async (req, res) => {
  res.status(201).json(await posts.createPost(req.userId, req.body));
});

exports.remove = handle(async (req, res) => {
  await posts.deletePost(req.userId, req.params.id);
  res.status(204).end();
});

exports.like = handle(async (req, res) => {
  res.json(await posts.likePost(req.userId, req.params.id));
});

exports.unlike = handle(async (req, res) => {
  res.json(await posts.unlikePost(req.userId, req.params.id));
});

// Giới hạn ngày trả 429 kèm số giây tới 0 giờ hôm sau; phần còn lại để error handler chung xử lý.
exports.errors = (error, _req, res, next) => {
  if (error?.statusCode && error.retryAfter) res.set('Retry-After', String(error.retryAfter));
  return next(error);
};
