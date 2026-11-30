// Đặt mật khẩu mới cho đúng một tài khoản, khi web chưa có chức năng đổi hay quên mật khẩu. Dùng để đóng tài khoản
// Super Admin của bộ seed cũ (mật khẩu từng nằm công khai trong lịch sử repo) hoặc cấp lại mật khẩu cho người dùng.
//
// Rào chắn:
// - Thiếu --apply thì chỉ chạy thử: tìm tài khoản và in vai trò, trạng thái; không ghi gì.
// - Chỉ đổi đúng một tài khoản theo email truyền vào; không tìm thấy thì dừng.
// - Mật khẩu mới lấy từ biến môi trường NEW_PASSWORD (ít nhất 16 ký tự), không bao giờ in ra; băm bcrypt 12 vòng như
//   lúc đăng ký. Không in chuỗi kết nối.
//
// Dùng (sao lưu trước khi ghi lên Atlas):
//   set "NEW_PASSWORD=<mật khẩu mới dài>"      (ngoặc kép: không dính khoảng trắng cuối dòng, không vỡ khi có & ^)
//   node --env-file=.env.atlas.local scripts/setUserPassword.js admin@runfurther.vn           (chạy thử)
//   node --env-file=.env.atlas.local scripts/setUserPassword.js admin@runfurther.vn --apply   (ghi)
//   set NEW_PASSWORD=                                                                           (xóa biến khỏi cửa sổ cmd)
// Ghi luôn passwordChangedAt, nên mọi token cấp trước lúc này bị từ chối ở request kế tiếp (services/authToken.js so
// đúng giá trị này, không so trước sau, nên đồng hồ máy chạy script lệch cũng không sao).
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const MIN_LENGTH = 16;
const BCRYPT_ROUNDS = 12;

/**
 * @param {{ email: string, password?: string, apply?: boolean }} options
 * @returns {Promise<{ mode: 'DRY_RUN'|'APPLY', systemRole: string, status: string }>}
 */
async function setUserPassword({ email, password, apply = false }) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!/^[^@\s]+@[^@\s]+$/.test(normalized)) throw new Error('Cần truyền đúng một email.');
  if (apply && (typeof password !== 'string' || password.length < MIN_LENGTH)) {
    throw new Error(`Cần biến môi trường NEW_PASSWORD dài ít nhất ${MIN_LENGTH} ký tự để chạy --apply.`);
  }
  const users = mongoose.connection.db.collection('users');
  const user = await users.findOne({ email: normalized }, { projection: { systemRole: 1, status: 1 } });
  if (!user) throw new Error(`Không có tài khoản ${normalized}. Không đổi gì.`);
  if (!apply) return { mode: 'DRY_RUN', systemRole: user.systemRole, status: user.status };
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const result = await users.updateOne({ _id: user._id }, { $set: { passwordHash, passwordChangedAt: new Date(), mustChangePassword: false, updatedAt: new Date() } });
  if (result.modifiedCount !== 1) throw new Error('Không cập nhật được mật khẩu.');
  return { mode: 'APPLY', systemRole: user.systemRole, status: user.status };
}

if (require.main === module) {
  require('dotenv').config();
  const email = process.argv.slice(2).find(arg => !arg.startsWith('--'));
  const apply = process.argv.includes('--apply');
  (async () => {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
    const result = await setUserPassword({ email, password: process.env.NEW_PASSWORD, apply });
    console.log(`${result.mode} trên database "${mongoose.connection.db.databaseName}": ${email} (${result.systemRole}, ${result.status})`);
    console.log(apply ? 'Đã đặt mật khẩu mới. Mật khẩu cũ không còn đăng nhập được.' : 'Chưa ghi gì. Kiểm đúng database và email, rồi chạy lại với --apply.');
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
}

module.exports = { setUserPassword };
