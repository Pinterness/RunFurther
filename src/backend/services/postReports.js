// Báo cáo bài đăng và xử lý của Super Admin (P20), làm theo cùng cách với báo cáo tin nhắn (chatReports.js):
// - Người xem báo cáo bài của người khác mà mình đang thấy được, kể cả khi chính mình bị khóa. Báo cáo lưu bản chụp chữ
//   của bài, nên tác giả xóa bài thì Super Admin vẫn xử lý được.
// - Super Admin "Bỏ qua", "Ẩn bài" hoặc "Khóa người đăng". Ẩn và khóa đóng luôn các báo cáo đang mở khác của cùng bài.
//   Khóa đặt trên ChatMember (cùng cờ với khóa nhắn tin), không đụng User.status, nên người bị khóa vẫn đặt vé và dùng
//   ví như bình thường.
// - Bỏ khóa đi qua chính báo cáo đã khóa, nên API admin không nhận id người dùng nào.
const mongoose = require('mongoose');
const Post = require('../models/Post');
const PostReport = require('../models/PostReport');
const { STATUSES } = require('../models/PostReport');
const { REASONS, NOTE_MAX } = require('../models/Report');
const ChatMember = require('../models/ChatMember');
const { findVisiblePost, takeDailySlot } = require('./postService');
const { encodeCursor, decodeCursor, cursorFilter } = require('./postCursor');
const ReportDailyCount = require('../models/ReportDailyCount');
const { findVisibleComment } = require('./postComments');
const PostComment = require('../models/PostComment');
const { loadPeople } = require('./chatService');
const { lockMember } = require('./memberLock');
const chatNotifier = require('./chatNotifier');
const transaction = require('./transaction');
const { httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const LIST_LIMIT = 50;
const REPORTS_PER_DAY = 20;
const ACTIONS = { DISMISS: 'DISMISSED', HIDE: 'HIDDEN', LOCK: 'LOCKED' };
const invalid = message => httpError(400, message, errorCodes.POST_REPORT_INVALID);
const missing = () => httpError(404, 'Không tìm thấy báo cáo.', errorCodes.POST_REPORT_NOT_FOUND);
const handled = () => httpError(409, 'Báo cáo này đã được xử lý.', errorCodes.POST_REPORT_HANDLED);
const present = report => ({ id: String(report._id), status: report.status, reason: report.reason });

function readReason(body) {
  const reason = body?.reason;
  const note = body?.note ?? '';
  if (!REASONS.includes(reason)) throw invalid('Chọn một lý do báo cáo.');
  if (typeof note !== 'string' || note.length > NOTE_MAX) throw invalid(`Ghi chú tối đa ${NOTE_MAX} ký tự.`);
  return { reason, note: note.trim() };
}

// Tạo báo cáo cho một thứ (bài hay một bình luận của bài) trong transaction; trùng thì trả báo cáo cũ (200). Mỗi người
// gửi tối đa 20 báo cáo mỗi ngày; báo cáo trùng không tốn lượt vì transaction hủy cả lượt đã lấy.
async function saveReport(key, fields, bump, now = new Date()) {
  try {
    const created = await transaction(async session => {
      await takeDailySlot(key.reporterId, now, session, { Counter: ReportDailyCount, perDay: REPORTS_PER_DAY, what: 'báo cáo' });
      const [report] = await PostReport.create([{ ...key, ...fields }], { session });
      await bump(session);
      return report;
    });
    return { status: 201, report: present(created) };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const existing = await PostReport.findOne(key).lean();
    // Trùng ở index cũ { reporterId, postId } còn sót (server chưa gỡ được) thì không có báo cáo nào khớp đúng key.
    if (!existing) throw httpError(409, 'Chưa gửi được báo cáo này. Bạn thử lại sau nhé.', errorCodes.POST_REPORT_HANDLED);
    return { status: 200, report: present(existing) };
  }
}

/**
 * Báo cáo một bài (POST /api/posts/:id/report). Báo cáo lại cùng bài thì trả báo cáo cũ (200), kể cả khi hai request
 * tới cùng lúc (index unique bắt trùng). Tạo báo cáo và tăng reportCount nằm chung một transaction.
 * @returns {Promise<{ status: 200 | 201, report: { id: string, status: string, reason: string } }>}
 */
async function createReport(userId, rawId, body, { now = new Date() } = {}) {
  // Đã báo cáo bài này rồi thì trả báo cáo cũ trước khi kiểm bài, để client gửi lại sau khi bài đã bị ẩn vẫn nhận 200.
  if (typeof rawId === 'string' && OBJECT_ID.test(rawId)) {
    const existing = await PostReport.findOne({ reporterId: userId, postId: rawId, commentId: null }).lean();
    if (existing) return { status: 200, report: present(existing) };
  }
  const post = await findVisiblePost(userId, rawId, now);
  if (String(post.authorId) === String(userId)) throw invalid('Bạn không báo cáo được bài của chính mình.');
  const fields = readReason(body);
  return saveReport(
    { reporterId: userId, postId: post._id, commentId: null },
    { reportedUserId: post.authorId, snapshot: { text: post.text, postedAt: post.createdAt }, ...fields },
    session => Post.updateOne({ _id: post._id }, { $inc: { reportCount: 1 } }, { session }),
  );
}

/**
 * Báo cáo một bình luận (POST /api/posts/:id/comments/:cid/report, P27). Vào cùng hàng chờ với báo cáo bài; báo cáo
 * lại cùng bình luận thì trả báo cáo cũ.
 * @returns {Promise<{ status: 200 | 201, report: { id: string, status: string, reason: string } }>}
 */
async function createCommentReport(userId, rawPostId, rawCommentId, body, { now = new Date() } = {}) {
  if ([rawPostId, rawCommentId].every(raw => typeof raw === 'string' && OBJECT_ID.test(raw))) {
    const existing = await PostReport.findOne({ reporterId: userId, postId: rawPostId, commentId: rawCommentId }).lean();
    if (existing) return { status: 200, report: present(existing) };
  }
  const { post, comment } = await findVisibleComment(userId, rawPostId, rawCommentId, now);
  if (String(comment.authorId) === String(userId)) throw invalid('Bạn không báo cáo được bình luận của chính mình.');
  const fields = readReason(body);
  return saveReport(
    { reporterId: userId, postId: post._id, commentId: comment._id },
    { reportedUserId: comment.authorId, snapshot: { text: comment.text, postedAt: comment.createdAt }, ...fields },
    async () => {},
  );
}

/**
 * Hàng chờ cho Super Admin (GET /api/posts/admin/reports?status=), 50 báo cáo mới nhất. Chỉ có bản chụp bài, lý do,
 * ghi chú, tên và màu avatar của hai bên; `post.hidden`, `post.deleted` cho biết bài gốc giờ ra sao; `reported.locked`
 * cho biết người bị báo cáo còn đang bị khóa bởi chính báo cáo này không (để hiện nút "Bỏ khóa").
 * @returns {Promise<{ reports: object[] }>}
 */
async function listReports({ status = 'OPEN', cursor: rawCursor } = {}) {
  if (!STATUSES.includes(status)) throw httpError(400, 'status không hợp lệ.', errorCodes.INVALID_QUERY);
  // Phân trang bằng cursor (soát chuyên gia 30-11): báo cáo cũ không bị báo cáo mới đẩy mất khỏi hàng chờ.
  const cursor = decodeCursor(rawCursor);
  const page = await PostReport.find({ status, ...cursorFilter(cursor) }).sort({ createdAt: -1, _id: -1 }).limit(LIST_LIMIT + 1).lean();
  const rows = page.slice(0, LIST_LIMIT);
  const userIds = [...new Set(rows.flatMap(row => [String(row.reporterId), String(row.reportedUserId)]))];
  const commentIds = rows.map(row => row.commentId).filter(Boolean);
  const [people, posts, comments, locks] = await Promise.all([
    loadPeople(userIds),
    Post.find({ _id: { $in: rows.map(row => row.postId) } }).select({ hiddenAt: 1 }).lean(),
    commentIds.length ? PostComment.find({ _id: { $in: commentIds } }).select({ hiddenAt: 1 }).lean() : [],
    ChatMember.find({ lockReportId: { $in: rows.map(row => row._id) }, lockedAt: { $ne: null } }).select({ lockReportId: 1 }).lean(),
  ]);
  const postState = new Map(posts.map(post => [String(post._id), post]));
  const commentState = new Map(comments.map(comment => [String(comment._id), comment]));
  const lockedBy = new Set(locks.map(lock => String(lock.lockReportId)));
  const person = id => {
    const found = people.get(String(id));
    return { displayName: found?.displayName ?? 'Người dùng RunFurther', avatarTheme: found?.avatarTheme ?? 'forest', avatarUrl: found?.avatarUrl ?? null, handle: found?.handle ?? null };
  };
  return {
    reports: rows.map(row => {
      const current = postState.get(String(row.postId));
      const onComment = Boolean(row.commentId);
      const currentComment = onComment ? commentState.get(String(row.commentId)) : null;
      return {
        id: String(row._id),
        reason: row.reason,
        note: row.note,
        status: row.status,
        createdAt: row.createdAt,
        handledAt: row.handledAt,
        // Báo cáo bình luận: bản chụp nằm ở `comment`, `post` chỉ cho biết bài chứa bình luận giờ ra sao.
        post: { id: String(row.postId), text: onComment ? null : row.snapshot.text, postedAt: onComment ? null : row.snapshot.postedAt, hidden: Boolean(current?.hiddenAt), deleted: !current },
        comment: onComment ? { id: String(row.commentId), text: row.snapshot.text, postedAt: row.snapshot.postedAt, hidden: Boolean(currentComment?.hiddenAt), deleted: !currentComment } : null,
        reporter: person(row.reporterId),
        reported: { ...person(row.reportedUserId), locked: lockedBy.has(String(row._id)) },
      };
    }),
    nextCursor: page.length > LIST_LIMIT ? encodeCursor(rows[rows.length - 1]) : null,
  };
}

function readReportId(raw) {
  if (typeof raw !== 'string' || !OBJECT_ID.test(raw)) throw missing();
  return raw;
}

/**
 * Xử lý một báo cáo đang mở (POST /api/posts/admin/reports/:id/resolve), action là DISMISS, HIDE hoặc LOCK. Mọi thay
 * đổi nằm trong một transaction; sau khi commit, LOCK ngắt socket chat của người bị khóa. Báo cáo đã xử lý thì 409.
 * @returns {Promise<{ report: { id: string, status: string } }>}
 */
async function resolveReport(adminId, rawId, body) {
  const id = readReportId(rawId);
  const status = ACTIONS[body?.action];
  if (!status) throw invalid('Chọn "Bỏ qua", "Ẩn bài" hoặc "Khóa người đăng".');
  const now = new Date();
  const admin = new mongoose.Types.ObjectId(String(adminId));
  const updated = await transaction(async session => {
    const report = await PostReport.findOneAndUpdate(
      { _id: id, status: 'OPEN' },
      { $set: { status, handledBy: admin, handledAt: now } },
      { new: true, session },
    ).lean();
    if (!report) throw (await PostReport.exists({ _id: id }).session(session)) ? handled() : missing();
    if (status !== 'DISMISSED') {
      // Báo cáo bình luận chỉ ẩn bình luận đó (và trừ commentCount nếu vừa ẩn); báo cáo bài ẩn cả bài. Các báo cáo khác
      // đang mở về đúng thứ đó cũng được đóng.
      if (report.commentId) {
        const { modifiedCount } = await PostComment.updateOne({ _id: report.commentId, hiddenAt: null }, { $set: { hiddenAt: now, hiddenBy: admin } }, { session });
        if (modifiedCount) await Post.updateOne({ _id: report.postId, commentCount: { $gt: 0 } }, { $inc: { commentCount: -1 } }, { session });
      } else {
        await Post.updateOne({ _id: report.postId, hiddenAt: null }, { $set: { hiddenAt: now, hiddenBy: admin } }, { session });
      }
      // Ẩn một bình luận chỉ đóng báo cáo về bình luận đó; ẩn cả bài thì đóng mọi báo cáo đang mở của bài, kể cả báo
      // cáo bình luận, vì không ai còn thấy những bình luận đó nữa.
      await PostReport.updateMany(
        { postId: report.postId, ...(report.commentId ? { commentId: report.commentId } : {}), status: 'OPEN', _id: { $ne: report._id } },
        { $set: { status: 'HIDDEN', handledBy: admin, handledAt: now } },
        { session },
      );
    }
    if (status === 'LOCKED') await lockMember(report.reportedUserId, { lockedAt: now, lockedBy: admin, lockReportId: report._id }, session);
    return report;
  });
  if (status === 'LOCKED') chatNotifier.disconnectUser(updated.reportedUserId);
  return { report: { id: String(updated._id), status: updated.status } };
}

/**
 * Bỏ khóa người đã bị khóa từ báo cáo bài này (POST /api/posts/admin/reports/:id/unlock). Chỉ gỡ khi khóa hiện tại
 * đúng là của báo cáo này; đã gỡ rồi hay khóa đến từ báo cáo khác thì 409. Bài đã ẩn vẫn ẩn.
 * @returns {Promise<void>}
 */
async function unlockFromReport(rawId) {
  const id = readReportId(rawId);
  const report = await PostReport.findById(id).select({ reportedUserId: 1 }).lean();
  if (!report) throw missing();
  const { modifiedCount } = await ChatMember.updateOne(
    { userId: report.reportedUserId, lockReportId: report._id, lockedAt: { $ne: null } },
    { $set: { lockedAt: null, lockedBy: null, lockReportId: null } },
  );
  if (!modifiedCount) throw httpError(409, 'Người này không còn bị khóa bởi báo cáo này.', errorCodes.POST_REPORT_HANDLED);
}

module.exports = { createReport, createCommentReport, listReports, resolveReport, unlockFromReport };
