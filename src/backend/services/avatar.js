// Ảnh đại diện (P29): dựng đường dẫn hiển thị từ trường `avatar` của User. Mọi service trả thông tin người dùng
// (tài khoản, cộng đồng, bài đăng, chat) đều đi qua đây, nên chỉ có một chỗ quyết định ảnh hiện ra thế nào.
const { presetUrl } = require('../../lib/avatarPresets.cjs');
const { avatarDeliveryUrl } = require('./cloudinary');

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

module.exports = { avatarUrlOf, ownAvatar };
