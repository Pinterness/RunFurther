// Cấp token đăng nhập (JWT) và luật token cũ mất hiệu lực khi mật khẩu đổi hoặc tài khoản bị khóa.
//
// Mỗi tài khoản có passwordChangedAt (mili giây). Token chỉ còn hiệu lực khi iat * 1000 > passwordChangedAt. iat của JWT
// tính bằng giây chẵn, nên:
//   - token cũ cấp trong cùng giây nhưng trước lúc đổi có iat * 1000 <= passwordChangedAt, vẫn bị từ chối;
//   - token mới cấp ngay sau lúc đổi (cùng giây) phải được ký với iat là giây kế tiếp, nếu không sẽ tự bị từ chối.
const jwt = require('jsonwebtoken');
const { httpError } = require('../lib/errors');

/**
 * Ký token đăng nhập cho một tài khoản, với iat luôn sau mốc đổi mật khẩu.
 * @param {{ _id: unknown, email: string, passwordChangedAt?: Date|null }} user
 * @returns {string}
 */
function signAccessToken(user) {
  if (!process.env.JWT_SECRET) throw httpError(500, 'Máy chủ chưa cấu hình đăng nhập.');
  const now = Math.floor(Date.now() / 1000);
  const afterChange = user.passwordChangedAt ? Math.floor(new Date(user.passwordChangedAt).getTime() / 1000) + 1 : 0;
  return jwt.sign(
    { sub: user._id.toString(), email: user.email, iat: Math.max(now, afterChange) },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' },
  );
}

/**
 * Token này có cấp trước lần đổi mật khẩu (hoặc lần bị khóa) gần nhất không.
 * Thiếu iat thì coi như cũ: không chứng minh được token cấp sau mốc thì không cho qua.
 * @param {{ iat?: number }} payload Nội dung token đã kiểm chữ ký.
 * @param {Date|null|undefined} passwordChangedAt
 * @returns {boolean}
 */
function isTokenRevoked(payload, passwordChangedAt) {
  if (!passwordChangedAt) return false;
  return !(Number(payload?.iat) * 1000 > new Date(passwordChangedAt).getTime());
}

module.exports = { signAccessToken, isTokenRevoked };
