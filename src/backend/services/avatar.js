// Ảnh đại diện (P29): dựng đường dẫn hiển thị từ trường `avatar` của User. Mọi service trả thông tin người dùng
// (tài khoản, cộng đồng, bài đăng, chat) đều đi qua đây, nên chỉ có một chỗ quyết định ảnh hiện ra thế nào.
const User = require('../models/User');
const { presetUrl } = require('../../lib/avatarPresets.cjs');
const { avatarDeliveryUrl, avatarPublicId, destroyImage } = require('./cloudinary');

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
 * Thay ảnh đại diện (null là xóa). Nếu ảnh hiện tại là ảnh tự tải thì xóa hẳn trên Cloudinary trước; Cloudinary lỗi
 * thì ném 502 và DB giữ nguyên, để DB không bao giờ báo "đã xóa" trong khi ảnh mặt vẫn còn trên mạng. Mã ảnh của mỗi
 * người là cố định, nên dù người dùng vừa tải bản mới giữa chừng thì destroy cũng xóa đúng bản đang có, và DB về null
 * là khớp. Dùng cho người dùng tự xóa, đổi sang hình có sẵn và Super Admin gỡ ảnh.
 * Khi DB không có ảnh tự tải vẫn thử xóa mã ảnh cố định: trình duyệt ghi lên mã đó trước bước xác nhận, nên một lần
 * xác nhận hỏng (mạng đứt, đóng tab) để lại ảnh trên Cloudinary mà DB không biết. Lần dọn này không bắt buộc thành công.
 * @param {string} userId Chủ ảnh.
 * @param {object | null} nextAvatar Giá trị avatar mới.
 * @param {object} [extraSet] Trường ghi kèm trong cùng lệnh (ví dụ ai gỡ, lúc nào).
 * @returns {Promise<import('mongoose').Document | null>} User sau khi đổi, null nếu không có tài khoản.
 */
async function replaceAvatar(userId, nextAvatar, extraSet = {}) {
  const current = await User.findById(userId).select('avatar').lean();
  if (!current) return null;
  if (current.avatar?.kind === 'upload' && current.avatar.publicId) await destroyImage(current.avatar.publicId);
  else await destroyImage(avatarPublicId(String(userId)), { timeoutMs: ORPHAN_TIMEOUT_MS }).catch(() => {});
  return User.findByIdAndUpdate(userId, { $set: { avatar: nextAvatar, ...extraSet } }, { new: true, runValidators: true });
}

module.exports = { avatarUrlOf, ownAvatar, replaceAvatar };
