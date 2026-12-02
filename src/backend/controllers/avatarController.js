// Ảnh đại diện của chính người dùng (P29). Route nằm ở authRoutes.js dưới /api/auth/me/avatar, đã qua verifyUserToken.
const User = require('../models/User');
const RunnerProfile = require('../models/RunnerProfile');
const { serializeUser } = require('./authController');
const { isAvatarPreset } = require('../../lib/avatarPresets.cjs');
const { uploadSignature, cloudinaryConfig, newAvatarPublicId, isGenuineUpload, inspectUpload } = require('../services/cloudinary');
const { replaceAvatar, discardImage, sweepTrash, dropPendingUpload } = require('../services/avatar');
const { isAtLeastAge } = require('../lib/age');
const { assert } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

// Dưới tuổi này thì lần tải ảnh đầu phải có xác nhận "Bố mẹ đã biết" (Nghị định 13/2023, điều 20).
const GUARDIAN_AGE = 16;

/** PUT /api/auth/me/avatar/preset { presetId }: chọn một hình có sẵn, chỉ nhận mã nằm trong danh sách trắng. */
async function choosePreset(req, res, next) {
  try {
    const presetId = req.body?.presetId;
    assert(isAvatarPreset(presetId), 400, 'Hình đại diện không có trong bộ hình có sẵn.', errorCodes.AVATAR_INVALID);
    // Đang có ảnh tự tải thì ảnh đó bị xóa hẳn trên Cloudinary trước, không nằm lại khi người dùng đã thôi dùng.
    const user = await replaceAvatar(req.userId, { kind: 'preset', presetId, updatedAt: new Date() });
    assert(user, 404, 'Không tìm thấy tài khoản.');
    res.json({ user: serializeUser(user) });
  } catch (error) { next(error); }
}

/**
 * POST /api/auth/me/avatar/signature { guardianAck? }: chữ ký để trình duyệt tải ảnh thẳng lên Cloudinary. Mọi tham số
 * (mã ảnh, định dạng, kích thước) do server chọn; body chỉ được đọc trường guardianAck. Mỗi lần ký một mã ảnh ngẫu nhiên
 * mới, lưu làm mã đang chờ; mã chờ cũ (có thể đã tải mà chưa xác nhận) bị dọn trên Cloudinary.
 * Mã chờ được đổi bằng một lệnh ghi duy nhất trả về giá trị cũ, nên mã bị thay thế luôn là đúng mã vừa mất hiệu lực:
 * hai lần xin chữ ký cùng lúc không để lại ảnh mồ côi, và một lần xác nhận chen vào giữa (mã chờ đã thành ảnh đại diện,
 * giá trị cũ là null) không làm ảnh đại diện bị xóa (soát lần 2, 12-02).
 */
async function requestSignature(req, res, next) {
  try {
    cloudinaryConfig(); // Thiếu cấu hình thì báo 503 trước khi lưu xác nhận nào.
    const [user, runner] = await Promise.all([
      User.findById(req.userId).select('avatarGuardianAckAt avatarTrash').lean(),
      RunnerProfile.findOne({ userId: req.userId }).select('dob').lean(),
    ]);
    assert(user, 404, 'Không tìm thấy tài khoản.');
    if (!user.avatarGuardianAckAt && !isAtLeastAge(runner?.dob, GUARDIAN_AGE)) {
      assert(req.body?.guardianAck === true, 400, 'Bạn dưới 16 tuổi: hãy tick ô "Bố mẹ đã biết mình đổi ảnh đại diện" trước khi tải ảnh.', errorCodes.AVATAR_GUARDIAN_REQUIRED);
      await User.updateOne({ _id: req.userId, avatarGuardianAckAt: null }, { $set: { avatarGuardianAckAt: new Date() } });
    }
    const publicId = newAvatarPublicId();
    const ticket = uploadSignature(publicId);
    const before = await User.findOneAndUpdate({ _id: req.userId }, { $set: { avatarPendingId: publicId } }, { new: false, projection: { avatarPendingId: 1 } }).lean();
    assert(before, 404, 'Không tìm thấy tài khoản.');
    await discardImage(req.userId, before.avatarPendingId);
    await sweepTrash(req.userId, user.avatarTrash);
    res.set('Cache-Control', 'no-store');
    res.json(ticket);
  } catch (error) { next(error); }
}

/**
 * PUT /api/auth/me/avatar { public_id, version, signature }: lưu ảnh vừa tải. Ba lớp kiểm:
 *   1. public_id phải đúng mã đang chờ server vừa cấp cho chính người này (mã ngẫu nhiên, dùng một lần);
 *   2. chữ ký phản hồi phải do Cloudinary ký (server tự ký lại từ public_id và version);
 *   3. Admin API phải thấy ảnh thật là jpg/png/webp tối đa 1024px, đúng version.
 * Nhờ vậy người dùng không gắn được URL bất kỳ, ảnh của người khác, hay phản hồi cũ làm avatar.
 */
async function confirmUpload(req, res, next) {
  try {
    const { public_id: publicId, version, signature } = req.body ?? {};
    const current = await User.findById(req.userId).select('avatar avatarPendingId').lean();
    assert(current, 404, 'Không tìm thấy tài khoản.');
    const stale = 'Lần tải ảnh này đã hết hiệu lực hoặc ảnh đã bị gỡ. Hãy chọn ảnh và tải lại.';
    assert(current.avatarPendingId, 409, stale, errorCodes.AVATAR_STALE);
    assert(publicId === current.avatarPendingId, 403, 'Ảnh này không phải ảnh vừa được cấp cho tài khoản của bạn.', errorCodes.AVATAR_FORBIDDEN);
    assert(Number.isSafeInteger(version) && version > 0, 400, 'Thông tin ảnh vừa tải không hợp lệ.', errorCodes.AVATAR_INVALID);
    assert(isGenuineUpload(publicId, version, signature), 400, 'Không xác minh được ảnh vừa tải. Vui lòng tải lại.', errorCodes.AVATAR_SIGNATURE_INVALID);
    const check = await inspectUpload(publicId, version);
    if (!check.ok) {
      // Ảnh không đạt: xóa nó (nếu có) và hủy mã chờ, để file lạ không nằm lại trên Cloudinary.
      if (check.exists) await discardImage(req.userId, publicId);
      await User.updateOne({ _id: req.userId, avatarPendingId: publicId }, { $set: { avatarPendingId: null } });
      assert(false, 400, 'Ảnh vừa tải không đạt yêu cầu: chỉ nhận ảnh JPG, PNG hoặc WebP, cạnh dài tối đa 1024px. Hãy chọn ảnh khác.', errorCodes.AVATAR_INVALID);
    }
    // Điều kiện "mã chờ vẫn là mã này" nằm ngay trong lệnh ghi: xóa ảnh, chọn hình có sẵn hay Super Admin gỡ ảnh giữa
    // chừng đều hủy mã chờ, nên lần xác nhận này không dựng lại ảnh được.
    const user = await User.findOneAndUpdate(
      { _id: req.userId, avatarPendingId: publicId },
      { $set: { avatar: { kind: 'upload', publicId, version, updatedAt: new Date() }, avatarPendingId: null } },
      { new: true, runValidators: true },
    );
    assert(user, 409, stale, errorCodes.AVATAR_STALE);
    // Ảnh mới đã lưu thì mới xóa ảnh cũ.
    if (current.avatar?.kind === 'upload' && current.avatar.publicId !== publicId) await discardImage(req.userId, current.avatar.publicId);
    res.json({ user: serializeUser(user) });
  } catch (error) { next(error); }
}

/** DELETE /api/auth/me/avatar: xóa ảnh đại diện, quay về chữ viết tắt. Ảnh tự tải bị xóa hẳn trên Cloudinary. */
async function removeOwnAvatar(req, res, next) {
  try {
    const user = await replaceAvatar(req.userId, null);
    assert(user, 404, 'Không tìm thấy tài khoản.');
    res.json({ user: serializeUser(user) });
  } catch (error) { next(error); }
}

/**
 * DELETE /api/auth/me/avatar/pending: bỏ ảnh đã tải lên Cloudinary mà chưa lưu được vào hồ sơ (nút "Bỏ ảnh này").
 * Chỉ dọn ảnh của mã đang chờ; ảnh đại diện đang dùng giữ nguyên (soát lần 2, 12-02: nút này từng gọi DELETE
 * /me/avatar nên xóa luôn ảnh đang dùng).
 */
async function removePendingUpload(req, res, next) {
  try {
    const user = await dropPendingUpload(req.userId);
    assert(user, 404, 'Không tìm thấy tài khoản.');
    res.json({ user: serializeUser(user) });
  } catch (error) { next(error); }
}

module.exports = { choosePreset, requestSignature, confirmUpload, removeOwnAvatar, removePendingUpload };
