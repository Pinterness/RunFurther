// Super Admin quản lý tài khoản người dùng: tìm, khóa và mở khóa (P19), gỡ ảnh đại diện không phù hợp (P29). Route nằm ở adminRoutes.js, đã qua
// verifyUserToken và requireSuperAdmin.
const User = require('../models/User');
const PasswordResetRequest = require('../models/PasswordResetRequest');
const transaction = require('../services/transaction');
const chatNotifier = require('../services/chatNotifier');
const { hashPassword, generateTemporaryPassword } = require('../services/password');
const { assert, escapeRegex } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');
const { avatarUrlOf, replaceAvatar } = require('../services/avatar');

const PAGE_SIZE = 20;
const STATUSES = ['ACTIVE', 'BANNED'];
const LIST_FIELDS = 'email fullName systemRole status statusReason statusChangedAt mustChangePassword createdAt avatar avatarTheme avatarRemovedAt';

// Chỉ trả những trường trang quản trị cần; không bao giờ có passwordHash.
function serializeUser(user) {
  return {
    id: String(user._id),
    email: user.email,
    fullName: user.fullName,
    systemRole: user.systemRole,
    status: user.status,
    statusReason: user.statusReason ?? null,
    statusChangedAt: user.statusChangedAt ?? null,
    mustChangePassword: Boolean(user.mustChangePassword),
    createdAt: user.createdAt,
    // Ảnh đại diện để Super Admin xem và gỡ nếu không phù hợp; chỉ có đường dẫn hiển thị, không có mã ảnh Cloudinary.
    avatarUrl: avatarUrlOf(user.avatar),
    avatarKind: user.avatar?.kind ?? null,
    avatarTheme: user.avatarTheme ?? 'forest',
    avatarRemovedAt: user.avatarRemovedAt ?? null,
  };
}

/** GET /api/admin/platform/users?q=&page= : tìm theo email hoặc họ tên, mới tạo trước, 20 tài khoản mỗi trang. */
async function listUsers(req, res, next) {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const filter = q ? { $or: [{ email: { $regex: escapeRegex(q), $options: 'i' } }, { fullName: { $regex: escapeRegex(q), $options: 'i' } }] } : {};
    const [users, total] = await Promise.all([
      User.find(filter).select(LIST_FIELDS).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      User.countDocuments(filter),
    ]);
    res.json({ users: users.map(serializeUser), total, page, pageSize: PAGE_SIZE });
  } catch (error) { next(error); }
}

/**
 * Không được đụng tới chính mình hay một Super Admin khác (khóa, đặt lại mật khẩu). Bộ lọc này dùng luôn trong lệnh
 * ghi, nên dù vai trò đổi giữa chừng thì lệnh ghi cũng không khớp.
 */
async function assertManageable(req, id) {
  assert(String(id) !== String(req.userId), 403, 'Không thể thao tác trên chính tài khoản của bạn.', errorCodes.USER_ADMIN_FORBIDDEN);
  const target = await User.findById(id).select('systemRole status').lean();
  assert(target, 404, 'Không tìm thấy tài khoản.', errorCodes.USER_ADMIN_NOT_FOUND);
  assert(target.systemRole !== 'SUPER_ADMIN', 403, 'Không thể thao tác trên tài khoản Super Admin khác.', errorCodes.USER_ADMIN_FORBIDDEN);
  return target;
}
const CONFLICT_MESSAGE = 'Tài khoản vừa thay đổi, vui lòng tải lại danh sách.';
const manageableFilter = id => ({ _id: id, systemRole: { $ne: 'SUPER_ADMIN' } });

/**
 * PATCH /api/admin/platform/users/:id/status { status, reason }. Khóa thì đặt luôn passwordChangedAt, nên token
 * đang dùng bị từ chối ngay ở request kế tiếp và vẫn không dùng lại được sau khi mở khóa.
 */
async function setUserStatus(req, res, next) {
  try {
    const { status, reason } = req.body ?? {};
    assert(STATUSES.includes(status), 400, 'Trạng thái tài khoản không hợp lệ.', errorCodes.USER_ADMIN_INVALID);
    assert(typeof reason === 'string' && reason.trim() && reason.length <= 1000, 400, 'Phải nhập lý do (tối đa 1000 ký tự).', errorCodes.USER_ADMIN_INVALID);
    await assertManageable(req, req.params.id);
    const now = new Date();
    const update = { status, statusReason: reason.trim(), statusChangedAt: now, statusChangedBy: req.userId };
    if (status === 'BANNED') update.passwordChangedAt = now;
    const user = await User.findOneAndUpdate(manageableFilter(req.params.id), { $set: update }, { new: true, runValidators: true }).select(LIST_FIELDS).lean();
    assert(user, 409, CONFLICT_MESSAGE, errorCodes.USER_ADMIN_CONFLICT);
    if (status === 'BANNED') chatNotifier.disconnectUser(user._id);
    res.json({ user: serializeUser(user) });
  } catch (error) { next(error); }
}

/**
 * POST /api/admin/platform/users/:id/reset-password. Không gửi mail: mật khẩu tạm chỉ nằm trong phản hồi này, để Super
 * Admin báo trực tiếp cho người dùng; server chỉ lưu bản băm và không ghi ra log. Người dùng bị buộc đổi mật khẩu ở lần
 * đăng nhập kế tiếp (mustChangePassword), token cũ và socket chat cũ mất hiệu lực.
 */
async function resetUserPassword(req, res, next) {
  try {
    const target = await assertManageable(req, req.params.id);
    // Người đang bị khóa vẫn không đăng nhập được bằng mật khẩu tạm, nên phải mở khóa trước; nếu không, yêu cầu quên mật
    // khẩu bị đóng mà người dùng vẫn bị chặn.
    assert(target.status === 'ACTIVE', 409, 'Tài khoản đang bị khóa. Hãy mở khóa trước rồi mới đặt lại mật khẩu.', errorCodes.USER_ADMIN_LOCKED);
    const temporaryPassword = generateTemporaryPassword();
    const now = new Date();
    const update = { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, passwordChangedAt: now, passwordResetBy: req.userId, passwordResetAt: now };
    // Cùng một transaction: đổi mật khẩu và đóng yêu cầu quên mật khẩu đang mở của người này (nếu có).
    const user = await transaction(async session => {
      const updated = await User.findOneAndUpdate({ ...manageableFilter(req.params.id), status: 'ACTIVE' }, { $set: update }, { new: true, session }).select(LIST_FIELDS).lean();
      assert(updated, 409, CONFLICT_MESSAGE, errorCodes.USER_ADMIN_CONFLICT);
      await PasswordResetRequest.updateMany({ userId: updated._id, status: 'OPEN' }, { $set: { status: 'DONE', handledBy: req.userId, handledAt: now } }, { session });
      return updated;
    });
    chatNotifier.disconnectUser(user._id);
    res.set('Cache-Control', 'no-store');
    res.json({ temporaryPassword, user: serializeUser(user) });
  } catch (error) { next(error); }
}

/** GET /api/admin/platform/password-requests: yêu cầu quên mật khẩu đang mở, mới cập nhật trước, tối đa 50. */
async function listPasswordRequests(req, res, next) {
  try {
    const items = await PasswordResetRequest.find({ status: 'OPEN' }).sort({ updatedAt: -1 }).limit(50)
      .populate('userId', 'fullName phone status systemRole').lean();
    res.json({
      requests: items.map(item => ({
        id: String(item._id),
        email: item.email,
        note: item.note,
        requestCount: item.requestCount,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        // Thông tin để Super Admin xác minh người gửi trước khi đặt lại mật khẩu.
        user: item.userId ? { id: String(item.userId._id), fullName: item.userId.fullName, phone: item.userId.phone ?? null, status: item.userId.status, systemRole: item.userId.systemRole } : null,
      })),
    });
  } catch (error) { next(error); }
}

/** POST /api/admin/platform/password-requests/:id/dismiss: bỏ qua yêu cầu (ví dụ không xác minh được người gửi). */
async function dismissPasswordRequest(req, res, next) {
  try {
    const item = await PasswordResetRequest.findOneAndUpdate(
      { _id: req.params.id, status: 'OPEN' },
      { $set: { status: 'DISMISSED', handledBy: req.userId, handledAt: new Date() } },
      { new: true },
    ).lean();
    assert(item, 404, 'Không tìm thấy yêu cầu đang mở.', errorCodes.PASSWORD_REQUEST_NOT_FOUND);
    res.json({ request: { id: String(item._id), status: item.status } });
  } catch (error) { next(error); }
}

/**
 * DELETE /api/admin/platform/users/:id/avatar: gỡ ảnh đại diện không phù hợp. Chỉ gỡ ảnh tự tải (hình có sẵn nằm trong
 * danh sách trắng). Dùng chung hàm xóa với người dùng tự xóa: xóa hẳn trên Cloudinary kèm hủy bản trên CDN; Cloudinary
 * lỗi thì 502 và không đổi gì. Ghi ai gỡ và lúc nào. Mã đang chờ của người dùng cũng bị hủy, nên một phản hồi tải lên
 * cũ hay đang dở không dựng lại được ảnh vừa bị gỡ.
 */
async function removeUserAvatar(req, res, next) {
  try {
    await assertManageable(req, req.params.id);
    const target = await User.findById(req.params.id).select('avatar').lean();
    assert(target?.avatar?.kind === 'upload', 409, 'Tài khoản này không có ảnh tự tải để gỡ.', errorCodes.AVATAR_NOTHING_TO_REMOVE);
    const user = await replaceAvatar(req.params.id, null, { avatarRemovedBy: req.userId, avatarRemovedAt: new Date() });
    assert(user, 404, 'Không tìm thấy tài khoản.', errorCodes.USER_ADMIN_NOT_FOUND);
    res.json({ user: serializeUser(user) });
  } catch (error) { next(error); }
}

module.exports = { listUsers, setUserStatus, resetUserPassword, listPasswordRequests, dismissPasswordRequest, removeUserAvatar };
