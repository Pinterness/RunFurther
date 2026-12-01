// Ảnh đại diện của chính người dùng (P29). Route nằm ở authRoutes.js dưới /api/auth/me/avatar, đã qua verifyUserToken.
const User = require('../models/User');
const RunnerProfile = require('../models/RunnerProfile');
const { serializeUser } = require('./authController');
const { isAvatarPreset } = require('../../lib/avatarPresets.cjs');
const { uploadSignature, cloudinaryConfig, avatarPublicId, isGenuineUpload } = require('../services/cloudinary');
const { replaceAvatar } = require('../services/avatar');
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
 * (mã ảnh, định dạng, kích thước) do server chọn; body chỉ được đọc trường guardianAck.
 */
async function requestSignature(req, res, next) {
  try {
    cloudinaryConfig(); // Thiếu cấu hình thì báo 503 trước khi lưu xác nhận nào.
    const [user, runner] = await Promise.all([
      User.findById(req.userId).select('avatarGuardianAckAt').lean(),
      RunnerProfile.findOne({ userId: req.userId }).select('dob').lean(),
    ]);
    assert(user, 404, 'Không tìm thấy tài khoản.');
    if (!user.avatarGuardianAckAt && !isAtLeastAge(runner?.dob, GUARDIAN_AGE)) {
      assert(req.body?.guardianAck === true, 400, 'Bạn dưới 16 tuổi: hãy tick ô "Bố mẹ đã biết mình đổi ảnh đại diện" trước khi tải ảnh.', errorCodes.AVATAR_GUARDIAN_REQUIRED);
      await User.updateOne({ _id: req.userId, avatarGuardianAckAt: null }, { $set: { avatarGuardianAckAt: new Date() } });
    }
    res.set('Cache-Control', 'no-store');
    res.json(uploadSignature(String(req.userId)));
  } catch (error) { next(error); }
}

/**
 * PUT /api/auth/me/avatar { public_id, version, signature }: lưu ảnh vừa tải, sau khi kiểm phản hồi đúng là của
 * Cloudinary (server tự ký lại từ public_id và version). Nhờ vậy người dùng không gắn được một URL bất kỳ, hay ảnh của
 * người khác, làm avatar.
 */
async function confirmUpload(req, res, next) {
  try {
    const { public_id: publicId, version, signature } = req.body ?? {};
    assert(publicId === avatarPublicId(String(req.userId)), 403, 'Ảnh này không thuộc tài khoản của bạn.', errorCodes.AVATAR_FORBIDDEN);
    assert(Number.isSafeInteger(version) && version > 0, 400, 'Thông tin ảnh vừa tải không hợp lệ.', errorCodes.AVATAR_INVALID);
    assert(isGenuineUpload(publicId, version, signature), 400, 'Không xác minh được ảnh vừa tải. Vui lòng tải lại.', errorCodes.AVATAR_SIGNATURE_INVALID);
    // Chỉ nhận phiên bản mới hơn mọi phiên bản đã từng lưu; điều kiện nằm ngay trong lệnh ghi nên hai request đồng thời
    // cũng không ghi đè ngược.
    const user = await User.findOneAndUpdate(
      { _id: req.userId, avatarMaxVersion: { $not: { $gte: version } } },
      { $set: { avatar: { kind: 'upload', publicId, version, updatedAt: new Date() }, avatarMaxVersion: version } },
      { new: true, runValidators: true },
    );
    assert(user, 409, 'Ảnh này đã cũ hoặc đã bị gỡ. Hãy tải một ảnh mới.', errorCodes.AVATAR_STALE);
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

module.exports = { choosePreset, requestSignature, confirmUpload, removeOwnAvatar };
