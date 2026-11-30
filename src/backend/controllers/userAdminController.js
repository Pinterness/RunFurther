// Super Admin quản lý tài khoản người dùng: tìm, khóa và mở khóa (P19). Route nằm ở adminRoutes.js, đã qua
// verifyUserToken và requireSuperAdmin.
const User = require('../models/User');
const chatNotifier = require('../services/chatNotifier');
const { hashPassword, generateTemporaryPassword } = require('../services/password');
const { assert, escapeRegex } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

const PAGE_SIZE = 20;
const STATUSES = ['ACTIVE', 'BANNED'];
const LIST_FIELDS = 'email fullName systemRole status statusReason statusChangedAt mustChangePassword createdAt';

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
  const target = await User.findById(id).select('systemRole').lean();
  assert(target, 404, 'Không tìm thấy tài khoản.', errorCodes.USER_ADMIN_NOT_FOUND);
  assert(target.systemRole !== 'SUPER_ADMIN', 403, 'Không thể thao tác trên tài khoản Super Admin khác.', errorCodes.USER_ADMIN_FORBIDDEN);
}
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
    assert(user, 409, 'Tài khoản vừa thay đổi, vui lòng tải lại danh sách.', errorCodes.USER_ADMIN_FORBIDDEN);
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
    await assertManageable(req, req.params.id);
    const temporaryPassword = generateTemporaryPassword();
    const update = { passwordHash: await hashPassword(temporaryPassword), mustChangePassword: true, passwordChangedAt: new Date() };
    const user = await User.findOneAndUpdate(manageableFilter(req.params.id), { $set: update }, { new: true }).select(LIST_FIELDS).lean();
    assert(user, 409, 'Tài khoản vừa thay đổi, vui lòng tải lại danh sách.', errorCodes.USER_ADMIN_FORBIDDEN);
    chatNotifier.disconnectUser(user._id);
    res.set('Cache-Control', 'no-store');
    res.json({ temporaryPassword, user: serializeUser(user) });
  } catch (error) { next(error); }
}

module.exports = { listUsers, setUserStatus, resetUserPassword };
