// Luật mật khẩu dùng chung cho đăng ký, tự đổi mật khẩu và Super Admin đặt lại mật khẩu.
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const PASSWORD_MIN_LENGTH = 8;
const BCRYPT_ROUNDS = 12;

/**
 * Băm mật khẩu bằng bcrypt 12 vòng, như lúc đăng ký.
 * @param {string} password
 * @returns {Promise<string>}
 */
const hashPassword = password => bcrypt.hash(password, BCRYPT_ROUNDS);

/**
 * Mật khẩu tạm khi Super Admin đặt lại: 9 byte ngẫu nhiên mã hóa base64url thành đúng 12 ký tự (A–Z, a–z, 0–9, - và _),
 * tức 72 bit ngẫu nhiên.
 * @returns {string}
 */
const generateTemporaryPassword = () => crypto.randomBytes(9).toString('base64url');

module.exports = { PASSWORD_MIN_LENGTH, hashPassword, generateTemporaryPassword };
