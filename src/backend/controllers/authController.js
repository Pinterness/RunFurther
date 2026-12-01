const bcrypt = require('bcryptjs');
const User = require('../models/User');
const RunnerProfile = require('../models/RunnerProfile');
const PasswordResetRequest = require('../models/PasswordResetRequest');
const transaction = require('../services/transaction');
const { profileData, serializeProfile } = require('../services/runnerProfileService');
const { signAccessToken } = require('../services/authToken');
const { PASSWORD_MIN_LENGTH, hashPassword } = require('../services/password');
const chatNotifier = require('../services/chatNotifier');
const { avatarUrlOf, ownAvatar } = require('../services/avatar');
const { assert } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

function createHttpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function serializeUser(user) {
  return {
    id: user._id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    avatarTheme: user.avatarTheme || 'forest',
    avatarUrl: avatarUrlOf(user.avatar),
    avatar: ownAvatar(user.avatar),
    avatarGuardianAckAt: user.avatarGuardianAckAt ?? null,
    walletId: user.walletId,
    systemRole: user.systemRole,
    status: user.status,
    mustChangePassword: Boolean(user.mustChangePassword),
    createdAt: user.createdAt,
  };
}

async function register(req, res, next) {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const fullName = typeof req.body.fullName === 'string' ? req.body.fullName.trim() : '';
    const phone = typeof req.body.phone === 'string' ? req.body.phone.trim() : undefined;

    if (!email || !fullName || !password) {
      throw createHttpError(400, 'Vui lòng nhập email, mật khẩu và họ tên.');
    }

    if (password.length < PASSWORD_MIN_LENGTH) {
      throw createHttpError(400, `Mật khẩu phải có ít nhất ${PASSWORD_MIN_LENGTH} ký tự.`);
    }

    const existingUser = await User.exists({ email });
    if (existingUser) {
      throw createHttpError(409, 'Email này đã có tài khoản. Hãy đăng nhập hoặc dùng email khác.');
    }

    const passwordHash = await hashPassword(password);
    const profile = profileData(req.body.profile, { required: true });
    const user = await transaction(async session => {
      const [user] = await User.create([{ email, passwordHash, fullName, phone }], { session });
      await RunnerProfile.create([{ userId: user._id, ...profile }], { session });
      signAccessToken(user); // Validate JWT configuration before committing the account.
      return user;
    });
    const token = signAccessToken(user);

    return res.status(201).json({ token, user: serializeUser(user) });
  } catch (error) {
    if (error.code === 11000) {
      return next(createHttpError(409, 'Email này đã có tài khoản. Hãy đăng nhập hoặc dùng email khác.'));
    }
    return next(error);
  }
}

async function login(req, res, next) {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      throw createHttpError(400, 'Vui lòng nhập email và mật khẩu.');
    }

    const user = await User.findOne({ email }).select('+passwordHash');
    const passwordMatches = user && (await bcrypt.compare(password, user.passwordHash));

    if (!passwordMatches) {
      throw createHttpError(401, 'Email hoặc mật khẩu không đúng.');
    }

    // Chỉ báo bị khóa khi đã đúng mật khẩu, để người lạ không dò được tài khoản nào đang bị khóa.
    assert(user.status === 'ACTIVE', 403, 'Tài khoản của bạn đã bị khóa. Liên hệ quản trị viên qua trang Hỗ trợ nếu cần.', errorCodes.AUTH_ACCOUNT_LOCKED);

    const token = signAccessToken(user);
    return res.status(200).json({ token, user: serializeUser(user) });
  } catch (error) {
    return next(error);
  }
}

async function getCurrentUser(req, res, next) {
  try {
    const user = await User.findById(req.userId);
    if (!user) {
      throw createHttpError(404, 'Không tìm thấy tài khoản.');
    }

    const profile = await RunnerProfile.findOne({ userId: user._id });
    return res.status(200).json({ user: serializeUser(user), profile: serializeProfile(profile) });
  } catch (error) {
    return next(error);
  }
}

async function updateCurrentUser(req, res, next) {
  try {
    const result = await transaction(async session => {
      const user = await User.findById(req.userId).session(session);
      if (!user) throw createHttpError(404, 'Không tìm thấy tài khoản.');
      for (const field of ['fullName', 'phone', 'avatarTheme']) if (req.body[field] !== undefined) {
        if (typeof req.body[field] !== 'string') throw createHttpError(400, 'Thông tin tài khoản không hợp lệ.');
        user[field] = req.body[field].trim();
      }
      await user.save({ session });
      let profile = await RunnerProfile.findOne({ userId: user._id }).session(session);
      if (!profile) profile = new RunnerProfile({ userId: user._id });
      Object.assign(profile, profileData(req.body.profile, { required: req.body.profile?.birthday !== undefined }));
      await profile.save({ session });
      return { user: serializeUser(user), profile: serializeProfile(profile) };
    });
    res.json(result);
  } catch (error) { next(error); }
}
/**
 * Người dùng tự đổi mật khẩu. Sai mật khẩu hiện tại trả 400 chứ không phải 401: client gặp 401 là đăng xuất luôn.
 * Đổi xong thì mọi token cũ (kể cả ở thiết bị khác) mất hiệu lực, socket chat mở bằng token cũ bị ngắt, và người
 * dùng nhận token mới để ở lại trang.
 */
async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body ?? {};
    assert(typeof currentPassword === 'string' && currentPassword && typeof newPassword === 'string', 400, 'Vui lòng nhập mật khẩu hiện tại và mật khẩu mới.', errorCodes.AUTH_PASSWORD_INVALID);
    assert(newPassword.length >= PASSWORD_MIN_LENGTH, 400, `Mật khẩu mới phải có ít nhất ${PASSWORD_MIN_LENGTH} ký tự.`, errorCodes.AUTH_PASSWORD_WEAK);
    const user = await User.findById(req.userId).select('+passwordHash');
    assert(user, 404, 'Không tìm thấy tài khoản.');
    assert(await bcrypt.compare(currentPassword, user.passwordHash), 400, 'Mật khẩu hiện tại không đúng.', errorCodes.AUTH_PASSWORD_WRONG);
    assert(newPassword !== currentPassword, 400, 'Mật khẩu mới phải khác mật khẩu hiện tại.', errorCodes.AUTH_PASSWORD_UNCHANGED);
    user.passwordHash = await hashPassword(newPassword);
    user.passwordChangedAt = new Date();
    user.mustChangePassword = false;
    await user.save();
    chatNotifier.disconnectUser(user._id);
    return res.json({ token: signAccessToken(user), user: serializeUser(user) });
  } catch (error) { return next(error); }
}

const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;
const RESET_REQUEST_REPLY = 'Đã ghi nhận yêu cầu. Nếu email này có tài khoản, quản trị viên sẽ xác minh và liên hệ với bạn để đặt lại mật khẩu.';

/**
 * Khách quên mật khẩu gửi yêu cầu cho Super Admin (không gửi mail). Phản hồi luôn như nhau dù email có tài khoản hay
 * không, để không ai dò được email nào đã đăng ký. Chỉ lưu khi email có tài khoản; mỗi tài khoản một yêu cầu đang mở.
 */
async function requestPasswordReset(req, res, next) {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const note = req.body?.note ?? '';
    assert(email.length <= 254 && EMAIL_PATTERN.test(email), 400, 'Vui lòng nhập đúng email đã đăng ký.', errorCodes.PASSWORD_REQUEST_INVALID);
    assert(typeof note === 'string' && note.length <= 500, 400, 'Ghi chú tối đa 500 ký tự.', errorCodes.PASSWORD_REQUEST_INVALID);
    const user = await User.findOne({ email }).select('_id').lean();
    if (user) {
      try {
        await PasswordResetRequest.findOneAndUpdate(
          { userId: user._id, status: 'OPEN' },
          { $set: { email, note: note.trim() }, $inc: { requestCount: 1 } },
          { upsert: true, runValidators: true },
        );
      } catch (error) {
        // Hai lượt gửi cùng lúc: lượt kia đã tạo yêu cầu đang mở, nên lượt này coi như xong.
        if (error.code !== 11000) throw error;
      }
    }
    return res.status(202).json({ message: RESET_REQUEST_REPLY });
  } catch (error) { return next(error); }
}

module.exports = { register, login, getCurrentUser, updateCurrentUser, changePassword, requestPasswordReset, serializeUser };
