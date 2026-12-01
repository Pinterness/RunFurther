// Ảnh đại diện của chính người dùng (P29). Route nằm ở authRoutes.js dưới /api/auth/me/avatar, đã qua verifyUserToken.
const User = require('../models/User');
const { serializeUser } = require('./authController');
const { isAvatarPreset } = require('../../lib/avatarPresets.cjs');
const { assert } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

/** PUT /api/auth/me/avatar/preset { presetId }: chọn một hình có sẵn, chỉ nhận mã nằm trong danh sách trắng. */
async function choosePreset(req, res, next) {
  try {
    const presetId = req.body?.presetId;
    assert(isAvatarPreset(presetId), 400, 'Hình đại diện không có trong bộ hình có sẵn.', errorCodes.AVATAR_INVALID);
    const user = await User.findByIdAndUpdate(
      req.userId,
      { $set: { avatar: { kind: 'preset', presetId, updatedAt: new Date() } } },
      { new: true, runValidators: true },
    );
    assert(user, 404, 'Không tìm thấy tài khoản.');
    res.json({ user: serializeUser(user) });
  } catch (error) { next(error); }
}

module.exports = { choosePreset };
