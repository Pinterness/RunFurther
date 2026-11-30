// Route /api/posts chỉ đọc request và trả kết quả; mọi luật nằm trong postService.
const { handle } = require('../lib/asyncHandler');
const posts = require('../services/postService');
const reports = require('../services/postReports');
const comments = require('../services/postComments');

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

exports.report = handle(async (req, res) => {
  const { status, report } = await reports.createReport(req.userId, req.params.id, req.body);
  res.status(status).json({ report });
});

exports.comments = handle(async (req, res) => {
  res.json(await comments.listComments(req.userId, req.params.id, { cursor: req.query.cursor }));
});

exports.comment = handle(async (req, res) => {
  res.status(201).json(await comments.createComment(req.userId, req.params.id, req.body));
});

exports.removeComment = handle(async (req, res) => {
  await comments.deleteComment(req.userId, req.params.id, req.params.cid);
  res.status(204).end();
});

exports.reportComment = handle(async (req, res) => {
  const { status, report } = await reports.createCommentReport(req.userId, req.params.id, req.params.cid, req.body);
  res.status(status).json({ report });
});

exports.adminReports = handle(async (req, res) => {
  res.json(await reports.listReports({ status: req.query.status }));
});

exports.resolveReport = handle(async (req, res) => {
  res.json(await reports.resolveReport(req.userId, req.params.id, req.body));
});

exports.unlock = handle(async (req, res) => {
  await reports.unlockFromReport(req.params.id);
  res.status(204).end();
});

// Giới hạn ngày trả 429 kèm số giây tới 0 giờ hôm sau; phần còn lại để error handler chung xử lý.
exports.errors = (error, _req, res, next) => {
  if (error?.statusCode && error.retryAfter) res.set('Retry-After', String(error.retryAfter));
  return next(error);
};
