// Ảnh đại diện (P29): dựng đường dẫn hiển thị từ trường `avatar` của User. Mọi service trả thông tin người dùng
// (tài khoản, cộng đồng, bài đăng, chat) đều đi qua đây, nên chỉ có một chỗ quyết định ảnh hiện ra thế nào.
const User = require('../models/User');
const { presetUrl } = require('../../lib/avatarPresets.cjs');
const { avatarDeliveryUrl, destroyImage } = require('./cloudinary');
const { httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

// Lần dọn ảnh mồ côi chạy kèm mọi lần đổi hay xóa ảnh, nên chờ ngắn để Cloudinary chậm không làm chậm việc chọn hình.
const ORPHAN_TIMEOUT_MS = 4000;

/**
 * Đường dẫn ảnh để hiển thị, hoặc null khi chưa có ảnh (giao diện vẽ chữ viết tắt).
 * @param {{ kind: string, presetId?: string, publicId?: string, version?: number } | null | undefined} avatar Trường avatar của User.
 * @returns {string | null}
 */
function avatarUrlOf(avatar) {
  if (!avatar) return null;
  if (avatar.kind === 'preset') return presetUrl(avatar.presetId);
  if (avatar.kind === 'upload') return avatarDeliveryUrl(avatar.publicId, avatar.version);
  return null;
}

/**
 * Phần avatar trả cho chính chủ ở /api/auth/me: loại ảnh và mã hình có sẵn (để ô chọn đánh dấu đúng hình).
 * Không trả mã ảnh Cloudinary hay số phiên bản.
 */
function ownAvatar(avatar) {
  if (!avatar) return null;
  return avatar.kind === 'preset' ? { kind: 'preset', presetId: avatar.presetId } : { kind: avatar.kind };
}

/**
 * Xóa ảnh không còn ai dùng (ảnh cũ sau khi đổi, ảnh tải dở của mã chờ). Chờ ngắn và không chặn thao tác đang làm:
 * Cloudinary lỗi thì mã ảnh được ghi vào avatarTrash để lần thao tác ảnh sau xóa lại.
 * @param {unknown} userId Chủ ảnh.
 * @param {string | null | undefined} publicId Mã ảnh cần xóa.
 */
async function discardImage(userId, publicId) {
  if (!publicId) return;
  try {
    await destroyImage(publicId, { timeoutMs: ORPHAN_TIMEOUT_MS });
  } catch {
    await User.updateOne({ _id: userId }, { $addToSet: { avatarTrash: publicId } });
  }
}

/** Xóa lại các ảnh còn trong avatarTrash; ảnh nào xóa được thì bỏ khỏi danh sách. Không ném lỗi. */
async function sweepTrash(userId, trash) {
  for (const publicId of trash ?? []) {
    try {
      await destroyImage(publicId, { timeoutMs: ORPHAN_TIMEOUT_MS });
      await User.updateOne({ _id: userId }, { $pull: { avatarTrash: publicId } });
    } catch { /* còn trong danh sách, lần sau thử tiếp */ }
  }
}

/**
 * Thay ảnh đại diện (null là xóa). Nếu ảnh hiện tại là ảnh tự tải thì xóa hẳn trên Cloudinary trước; Cloudinary lỗi
 * thì ném 502 và DB giữ nguyên, để DB không bao giờ báo "đã xóa" trong khi ảnh mặt vẫn còn trên mạng. Dùng cho người dùng
 * tự xóa, đổi sang hình có sẵn và Super Admin gỡ ảnh.
 * - Mã đang chờ (ảnh đã tải mà chưa xác nhận, ví dụ mạng đứt hay đóng tab) cũng bị hủy và ảnh của nó bị dọn.
 * - Lệnh ghi chỉ chạy khi avatar vẫn như lúc đọc: nếu một lần xác nhận vừa lưu ảnh mới giữa chừng thì trả 409, không
 *   ghi đè ảnh đó thành null (soát 12-02).
 * - Ảnh của mã chờ chỉ bị dọn sau khi lệnh ghi thành công, và là đúng mã mà lệnh ghi vừa hủy: nếu dọn trước, một lần xác
 *   nhận chen vào giữa có thể vừa biến mã đó thành ảnh đại diện (soát lần 2, 12-02).
 * @param {string} userId Chủ ảnh.
 * @param {object | null} nextAvatar Giá trị avatar mới.
 * @param {object} [extraSet] Trường ghi kèm trong cùng lệnh (ví dụ ai gỡ, lúc nào).
 * @returns {Promise<import('mongoose').Document | null>} User sau khi đổi, null nếu không có tài khoản.
 */
async function replaceAvatar(userId, nextAvatar, extraSet = {}) {
  const current = await User.findById(userId).select('avatar avatarTrash').lean();
  if (!current) return null;
  if (current.avatar?.kind === 'upload' && current.avatar.publicId) await destroyImage(current.avatar.publicId);
  const unchanged = current.avatar ? { 'avatar.updatedAt': current.avatar.updatedAt } : { avatar: null };
  const before = await User.findOneAndUpdate(
    { _id: userId, ...unchanged },
    { $set: { avatar: nextAvatar, avatarPendingId: null, ...extraSet } },
    { new: false, runValidators: true, projection: { avatarPendingId: 1 } },
  ).lean();
  if (!before) throw httpError(409, 'Ảnh đại diện vừa thay đổi ở nơi khác. Hãy tải lại trang rồi thử lại.', errorCodes.AVATAR_CHANGED);
  await discardImage(userId, before.avatarPendingId);
  await sweepTrash(userId, current.avatarTrash);
  return User.findById(userId);
}

/**
 * Bỏ lần tải đang chờ (ảnh đã lên Cloudinary mà chưa lưu được vào hồ sơ): hủy mã chờ rồi dọn ảnh của nó. Ảnh đại diện
 * đang dùng giữ nguyên. Không có gì đang chờ thì không làm gì.
 * @returns {Promise<import('mongoose').Document | null>} User sau khi bỏ, null nếu không có tài khoản.
 */
async function dropPendingUpload(userId) {
  const before = await User.findOneAndUpdate({ _id: userId }, { $set: { avatarPendingId: null } }, { new: false, projection: { avatarPendingId: 1 } }).lean();
  if (!before) return null;
  await discardImage(userId, before.avatarPendingId);
  return User.findById(userId);
}

module.exports = { avatarUrlOf, ownAvatar, replaceAvatar, discardImage, sweepTrash, dropPendingUpload };
