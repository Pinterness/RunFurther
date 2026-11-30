// Khóa nhắn tin và đăng bài của một người (ChatMember.lockedAt), dùng chung cho báo cáo tin nhắn (chatReports) và báo
// cáo bài (postReports). Người đang bị khóa thì giữ nguyên khóa cũ: lockReportId vẫn trỏ về báo cáo đã khóa trước, nên
// nút "Bỏ khóa" của báo cáo đó vẫn chạy và hàng chờ vẫn hiện đúng ai đang khóa người này (sửa sau code-review P20).
const ChatMember = require('../models/ChatMember');

/**
 * @param {unknown} userId Người bị khóa.
 * @param {{ lockedAt: Date, lockedBy: unknown, lockReportId: unknown }} lock
 * @param {import('mongoose').ClientSession} session Transaction đang xử lý báo cáo.
 * @returns {Promise<boolean>} true khi khóa mới được đặt; false khi người này đã bị khóa từ trước.
 */
async function lockMember(userId, lock, session) {
  const member = await ChatMember.findOne({ userId }).select({ lockedAt: 1 }).session(session).lean();
  if (member?.lockedAt) return false;
  await ChatMember.updateOne({ userId }, { $set: lock }, { upsert: true, session });
  return true;
}

module.exports = { lockMember };
