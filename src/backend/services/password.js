// Luật mật khẩu dùng chung cho đăng ký, tự đổi mật khẩu và Super Admin đặt lại mật khẩu.
const bcrypt = require('bcryptjs');

const PASSWORD_MIN_LENGTH = 8;
const BCRYPT_ROUNDS = 12;

/**
 * Băm mật khẩu bằng bcrypt 12 vòng, như lúc đăng ký.
 * @param {string} password
 * @returns {Promise<string>}
 */
const hashPassword = password => bcrypt.hash(password, BCRYPT_ROUNDS);

module.exports = { PASSWORD_MIN_LENGTH, hashPassword };
