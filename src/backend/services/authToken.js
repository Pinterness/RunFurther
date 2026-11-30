// Cấp token đăng nhập (JWT) và luật token cũ mất hiệu lực khi mật khẩu đổi hoặc tài khoản bị khóa.
//
// Mỗi tài khoản có passwordChangedAt (mili giây), ghi lại mỗi lần đổi mật khẩu, đặt lại mật khẩu hay bị khóa. Token mang
// dấu phiên bản pwv = passwordChangedAt của chính bản tài khoản đã dùng để so mật khẩu (0 nếu chưa đổi lần nào). Token chỉ
// còn hiệu lực khi pwv khớp đúng giá trị hiện tại trong database.
// Vì sao không so iat (giờ cấp token) với passwordChangedAt: iat chỉ tính bằng giây, và đăng nhập chạy song song lúc
// đổi mật khẩu có thể đọc mật khẩu cũ trước lúc đổi nhưng ký token sau lúc đổi; so phiên bản thì cả hai trường hợp đều bị
// chặn, và không phụ thuộc đồng hồ của máy nào.
const jwt = require('jsonwebtoken');
const { httpError } = require('../lib/errors');

/**
 * Dấu phiên bản của mật khẩu hiện tại.
 * @param {Date|null|undefined} passwordChangedAt
 * @returns {number}
 */
const tokenVersion = passwordChangedAt => (passwordChangedAt ? new Date(passwordChangedAt).getTime() : 0);

/**
 * Ký token đăng nhập từ đúng bản tài khoản đã dùng để kiểm mật khẩu.
 * @param {{ _id: unknown, email: string, passwordChangedAt?: Date|null }} user
 * @returns {string}
 */
function signAccessToken(user) {
  if (!process.env.JWT_SECRET) throw httpError(500, 'Máy chủ chưa cấu hình đăng nhập.');
  return jwt.sign(
    { sub: user._id.toString(), email: user.email, pwv: tokenVersion(user.passwordChangedAt) },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' },
  );
}

/**
 * Token này có thuộc một phiên bản mật khẩu cũ (đã đổi, đã đặt lại hoặc tài khoản từng bị khóa) không.
 * Token không có pwv (cấp trước khi có luật này) chỉ còn dùng được với tài khoản chưa đổi mật khẩu lần nào.
 * @param {{ pwv?: number }} payload Nội dung token đã kiểm chữ ký.
 * @param {Date|null|undefined} passwordChangedAt Giá trị hiện tại trong database.
 * @returns {boolean}
 */
function isTokenRevoked(payload, passwordChangedAt) {
  return (Number(payload?.pwv) || 0) !== tokenVersion(passwordChangedAt);
}

module.exports = { signAccessToken, isTokenRevoked };
