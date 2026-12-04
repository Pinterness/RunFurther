const jwt = require('jsonwebtoken');
const EventAccount = require('../models/EventAccount');
const User = require('../models/User');
const Event = require('../models/Event');
const { isTokenRevoked } = require('../services/authToken');
const errorCodes = require('../lib/errorCodes');

// Lỗi do chính token (sai chữ ký, hết hạn, sub không phải id): trả 401. Lỗi khác (MongoDB trục trặc) là lỗi máy chủ:
// trả 401 thì client xóa token và đăng xuất người dùng đang đăng nhập đúng.
const TOKEN_ERRORS = ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError', 'CastError'];
// Còn mật khẩu tạm (mustChangePassword) thì chỉ được xem tài khoản và đổi mật khẩu.
const PASSWORD_CHANGE_ALLOWED = new Set(['GET /api/auth/me', 'PATCH /api/auth/password']);

function getBearerToken(req) {
  const authorization = req.headers.authorization;
  if (!authorization || !authorization.startsWith('Bearer ')) {
    return null;
  }

  return authorization.slice(7).trim();
}

function getEventId(req) {
  return (
    req.eventId ||
    req.event?._id ||
    req.params?.eventId ||
    req.body?.eventId ||
    req.query?.eventId ||
    req.headers['x-event-id']
  );
}

async function verifyUserToken(req, res, next) {
  const token = getBearerToken(req);
  if (!token) {
    return res.status(401).json({ message: 'Vui lòng đăng nhập để tiếp tục.' });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ message: 'Máy chủ chưa cấu hình đăng nhập.' });
  }

  let payload, user;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
    user = await User.findById(payload.sub).select('_id systemRole status passwordChangedAt mustChangePassword');
  } catch (error) {
    if (TOKEN_ERRORS.includes(error?.name)) return res.status(401).json({ message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' });
    return next(error);
  }
  if (!user) return res.status(401).json({ message: 'Tài khoản không còn tồn tại. Vui lòng đăng nhập lại.' });
  if (user.status !== 'ACTIVE') {
    return res.status(401).json({ message: 'Tài khoản của bạn đã bị khóa. Liên hệ quản trị viên qua trang Hỗ trợ nếu cần.', code: errorCodes.AUTH_ACCOUNT_LOCKED });
  }
  if (isTokenRevoked(payload, user.passwordChangedAt)) {
    return res.status(401).json({ message: 'Phiên đăng nhập đã hết hiệu lực vì mật khẩu vừa thay đổi hoặc tài khoản từng bị khóa. Vui lòng đăng nhập lại.', code: errorCodes.AUTH_TOKEN_REVOKED });
  }
  if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(`${req.method} ${req.baseUrl}${req.path}`)) {
    return res.status(403).json({ message: 'Bạn cần đổi mật khẩu tạm trước khi tiếp tục.', code: errorCodes.AUTH_PASSWORD_CHANGE_REQUIRED });
  }
  req.currentUser = user;
  req.user = payload;
  req.userId = payload.sub || payload.userId || payload.id;
  return next();
}

// Chỉ /login có rate limit, nên trước đây có thể dò PIN thẳng qua /search, /checkin, /race-kit.
// Đếm lần nhập sai theo IP và theo giải: cả trạm dùng chung một wifi mà nhập đúng PIN thì không bị chặn,
// còn khóa ở giải bị dò không ảnh hưởng trạm của giải khác.
const PIN_FAIL_MAX = 20;
const PIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const pinFailures = new Map();
setInterval(() => {
  for (const [key, item] of pinFailures) if (item.until <= Date.now()) pinFailures.delete(key);
}, PIN_FAIL_WINDOW_MS).unref();
function pinLocked(key) {
  const item = pinFailures.get(key);
  return Boolean(item && item.until > Date.now() && item.count >= PIN_FAIL_MAX);
}
function recordPinFailure(key) {
  let item = pinFailures.get(key);
  if (!item || item.until <= Date.now()) { item = { count: 0, until: Date.now() + PIN_FAIL_WINDOW_MS }; pinFailures.set(key, item); }
  item.count += 1;
}

async function verifyStaffLoginCode(req, res, next) {
  const loginCode = req.headers['x-login-code'];
  const eventId = getEventId(req);

  if (!eventId) {
    return res.status(400).json({ message: 'Event context is required.' });
  }

  if (typeof loginCode !== 'string' || !loginCode.trim()) {
    return res.status(401).json({ message: 'Staff login code is required.' });
  }

  const failureKey = req.ip + '|' + eventId;
  if (pinLocked(failureKey)) {
    res.set('Retry-After', String(Math.ceil((pinFailures.get(failureKey).until - Date.now()) / 1000)));
    return res.status(429).json({ message: 'Nhập sai mã nhân sự quá nhiều lần. Vui lòng thử lại sau ít phút.' });
  }

  try {
    const account = await EventAccount.findOne({
      eventId,
      loginCode: loginCode.trim().toUpperCase(),
      status: 'ACTIVE',
    });

    if (!account) {
      recordPinFailure(failureKey);
      return res.status(401).json({ message: 'Invalid or inactive staff login code.' });
    }

    if (['EVENT_ADMIN', 'MEDICAL'].includes(account.accountType)) return res.status(403).json({ message: 'Chủ giải và Y tế phải đăng nhập bằng tài khoản cá nhân.' });
    if (account.userId && !await User.exists({ _id: account.userId, status: 'ACTIVE', systemRole: { $ne: 'SUPER_ADMIN' } })) return res.status(401).json({ message: 'Tài khoản không được phép vận hành giải.' });
    if (!await Event.exists({ _id: eventId, ...require('../services/eventPolicy').availableEvent })) return res.status(409).json({ message: 'Sự kiện đã bị ẩn hoặc tạm ngừng.' });

    req.staffAccount = account;
    req.accountType = account.accountType;
    req.assignment = account.assignment;
    req.eventId = account.eventId;
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireAccountType(allowedTypes) {
  const permittedTypes = Array.isArray(allowedTypes) ? allowedTypes : [allowedTypes];

  return (req, res, next) => {
    if (!req.accountType || !permittedTypes.includes(req.accountType)) {
      return res.status(403).json({ message: 'Forbidden for this staff account type.' });
    }

    return next();
  };
}

async function getActiveUser(userId) {
  return User.findOne({ _id: userId, status: 'ACTIVE' }).select('_id fullName email systemRole status');
}

async function requireSuperAdmin(req, res, next) {
  try {
    if (!req.userId) {
      return res.status(401).json({ message: 'Authentication token is required.' });
    }

    const user = await getActiveUser(req.userId);
    if (!user || user.systemRole !== 'SUPER_ADMIN') {
      return res.status(403).json({ message: 'Super administrator access is required.' });
    }

    req.currentUser = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

// Event operations belong exclusively to the creator, never to platform moderators.
async function requireEventAdmin(req, res, next) {
  try {
    if (!req.userId) {
      return res.status(401).json({ message: 'Authentication token is required.' });
    }

    const eventId = getEventId(req);
    if (!eventId) {
      return res.status(400).json({ message: 'Event context is required.' });
    }

    const user = await getActiveUser(req.userId);
    if (!user) {
      return res.status(401).json({ message: 'User account is inactive or unavailable.' });
    }

    const event = await Event.findById(eventId).select('createdBy moderation');
    if (!event) return res.status(404).json({ message: 'Không tìm thấy sự kiện.' });

    if (user.systemRole === 'SUPER_ADMIN') {
      return res.status(403).json({ message: 'Super Admin chỉ kiểm duyệt, không vận hành sự kiện.' });
    }

    const eventAdminAccount = await EventAccount.findOne({
      eventId,
      userId: user._id,
      accountType: 'EVENT_ADMIN',
      status: 'ACTIVE',
    });

    const ownsEvent = String(event.createdBy) === String(user._id);
    if (!eventAdminAccount || !ownsEvent) {
      return res.status(403).json({ message: 'Event administrator access is required for this event.' });
    }
    // Duyệt thanh toán và hoàn tiền giải đã hủy (P24) vẫn chạy khi giải bị kiểm duyệt: tiền của người chạy không được kẹt.
    if (req.method !== 'GET' && ['HIDDEN', 'SUSPENDED'].includes(event.moderation?.state) && !req.path.includes('/payments/') && !(req.method === 'POST' && /^\/events\/[^/]+\/refund-all$/.test(req.path))) return res.status(409).json({ message: 'Sự kiện đang bị kiểm duyệt. Không thể thay đổi hay mở lại giải.' });

    req.currentUser = user;
    req.eventId = eventAdminAccount.eventId;
    req.eventAdminAccount = eventAdminAccount;
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  verifyUserToken,
  verifyStaffLoginCode,
  requireAccountType,
  requireSuperAdmin,
  requireEventAdmin,
  requireEventRoles,
};

function requireEventRoles(roles) {
  return async (req, res, next) => {
    const check = async () => {
      if (req.currentUser?.systemRole === 'SUPER_ADMIN') return res.status(403).json({ message: 'Super Admin không có quyền nghiệp vụ trong giải.' });
      if (!await Event.exists({ _id: getEventId(req), ...require('../services/eventPolicy').availableEvent })) return res.status(409).json({ message: 'Sự kiện đã bị ẩn hoặc tạm ngừng.' });
      const account = await EventAccount.findOne({ eventId: getEventId(req), userId: req.userId, status: 'ACTIVE', accountType: { $in: roles } });
      if (!account) return res.status(403).json({ message: 'Insufficient permissions for this event.' });
      if (account.accountType === 'EVENT_ADMIN' && !await Event.exists({ _id: getEventId(req), createdBy: req.userId })) return res.status(403).json({ message: 'Bạn không phải người tạo sự kiện này.' });
      req.staffAccount = account;
      req.accountType = account.accountType;
      return next();
    };
    try {
      // Lỗi máy chủ từ verifyUserToken phải đi tiếp tới errorHandler, không được rơi vào bước kiểm quyền.
      if (getBearerToken(req)) return await verifyUserToken(req, res, error => (error ? next(error) : check().catch(next)));
      return await verifyStaffLoginCode(req, res, () => requireAccountType(roles)(req, res, next));
    } catch (error) { return next(error); }
  };
}
