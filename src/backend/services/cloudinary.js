// Ký request gửi Cloudinary (P29) bằng crypto có sẵn của Node, không dùng thư viện cloudinary.
// Quy tắc theo tài liệu "Generating authentication signatures" (kiểm 12-02): lấy mọi tham số gửi đi trừ file,
// cloud_name, resource_type, api_key; sắp tên theo abc; nối "tên=giá trị" bằng "&"; cộng thẳng API secret vào cuối;
// băm SHA-1. Chữ ký kèm timestamp chỉ sống 1 giờ. API secret chỉ nằm ở biến môi trường của server, không bao giờ trả
// về trình duyệt và không ghi log.
const crypto = require('node:crypto');
const { httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');

const NOT_SIGNED = new Set(['file', 'cloud_name', 'resource_type', 'api_key', 'signature']);

/**
 * Chữ ký SHA-1 (hex) của một bộ tham số.
 * @param {Record<string, string | number>} params Tham số sẽ gửi Cloudinary.
 * @param {string} secret API secret.
 * @returns {string}
 */
function signParams(params, secret) {
  const payload = Object.keys(params)
    .filter(name => !NOT_SIGNED.has(name) && params[name] !== undefined && params[name] !== '')
    .sort()
    .map(name => `${name}=${params[name]}`)
    .join('&');
  return crypto.createHash('sha1').update(payload + secret).digest('hex');
}

/**
 * Máy dev và Render dùng chung một tài khoản Cloudinary, nên ảnh tách thư mục theo môi trường: ảnh thử ở máy không lẫn
 * với ảnh người dùng thật, và xóa ảnh thử không chạm ảnh thật.
 * @param {string | undefined} [env] Giá trị NODE_ENV.
 */
function avatarFolder(env = process.env.NODE_ENV) {
  return env === 'production' ? 'avatars' : 'dev/avatars';
}

/** Mã ảnh (public_id) duy nhất của một người dùng: server tự chọn, người dùng không tự đặt được. */
function avatarPublicId(userId) {
  return `${avatarFolder()}/${userId}`;
}

/** Cấu hình đọc lúc gọi (không đọc lúc nạp module). Thiếu biến nào thì báo tải ảnh tạm tắt, không ký bằng secret rỗng. */
function cloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw httpError(503, 'Tải ảnh đại diện đang tạm tắt. Bạn vẫn chọn được hình có sẵn.', errorCodes.AVATAR_UPLOAD_UNAVAILABLE);
  }
  return { cloudName, apiKey, apiSecret };
}

// Tham số cố định do server chọn. allowed_formats chặn SVG/HTML; transformation là biến đổi khi nhận: Cloudinary chỉ
// lưu bản đã thu về cạnh dài tối đa 1024px.
const UPLOAD_RULES = Object.freeze({
  overwrite: 'true',
  invalidate: 'true',
  allowed_formats: 'jpg,png,webp',
  transformation: 'c_limit,w_1024,h_1024',
});

/**
 * Bộ trường để trình duyệt gửi thẳng lên Cloudinary (file không đi qua Render).
 * @param {string} userId Người đang đăng nhập.
 * @param {Date} [now] Thời điểm ký.
 * @returns {{ uploadUrl: string, fields: Record<string, string | number> }}
 */
function uploadSignature(userId, now = new Date()) {
  const { cloudName, apiKey, apiSecret } = cloudinaryConfig();
  const params = { ...UPLOAD_RULES, public_id: avatarPublicId(userId), timestamp: Math.floor(now.getTime() / 1000) };
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
    fields: { ...params, api_key: apiKey, signature: signParams(params, apiSecret) },
  };
}

/**
 * Chữ ký Cloudinary gửi kèm phản hồi tải lên (tài liệu "Verifying signatures in the JSON response"): SHA-1 của
 * "public_id=<mã>&version=<số>" cộng API secret.
 */
function responseSignature(publicId, version, secret) {
  return crypto.createHash('sha1').update(`public_id=${publicId}&version=${version}${secret}`).digest('hex');
}

/**
 * Phản hồi tải lên có đúng do Cloudinary ký không. So bằng timingSafeEqual để thời gian so không lộ chữ ký đúng có
 * bao nhiêu ký tự đầu trùng. Chỉ nhận đúng 40 ký tự hex thường, như Cloudinary trả.
 */
function isGenuineUpload(publicId, version, signature) {
  const { apiSecret } = cloudinaryConfig();
  if (typeof signature !== 'string' || !/^[0-9a-f]{40}$/.test(signature)) return false;
  const expected = Buffer.from(responseSignature(publicId, version, apiSecret), 'hex');
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

// Ảnh hiển thị: cắt vuông 256px quanh khuôn mặt, định dạng và chất lượng tự chọn theo trình duyệt (thường là webp).
// Ảnh đã qua biến đổi thì Cloudinary bỏ metadata EXIF (có thể chứa toạ độ GPS nơi chụp).
const DISPLAY_TRANSFORM = 'c_fill,g_face,w_256,h_256,f_auto,q_auto';

/** URL hiển thị của ảnh tự tải; null khi server chưa cấu hình cloud name (giao diện quay về chữ viết tắt). */
function avatarDeliveryUrl(publicId, version) {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  if (!cloudName || !publicId || !version) return null;
  return `https://res.cloudinary.com/${encodeURIComponent(cloudName)}/image/upload/${DISPLAY_TRANSFORM}/v${version}/${publicId}`;
}

const DESTROY_TIMEOUT_MS = 10_000;

/**
 * Xóa hẳn một ảnh trên Cloudinary (Upload API destroy). Ký kèm invalidate=true: mặc định của destroy là false, khi đó
 * bản đã phát qua CDN vẫn mở được dù ảnh gốc đã xóa. "not found" coi như đã xóa. Lỗi nào khác cũng ném 502, để nơi
 * gọi không đổi DB khi ảnh vẫn còn trên Cloudinary.
 * @param {string} publicId Mã ảnh.
 * @param {{ timeoutMs?: number }} [options] Thời gian chờ tối đa.
 */
async function destroyImage(publicId, { timeoutMs = DESTROY_TIMEOUT_MS } = {}) {
  let config;
  try { config = cloudinaryConfig(); } catch {
    // Câu báo của cloudinaryConfig ("vẫn chọn được hình có sẵn") sai ở đây: chính việc đổi hay xóa ảnh đang bị chặn.
    throw httpError(503, 'Máy chủ ảnh đang tạm tắt nên chưa xóa được ảnh. Ảnh đại diện vẫn giữ nguyên, vui lòng thử lại sau.', errorCodes.AVATAR_DELETE_FAILED);
  }
  const { cloudName, apiKey, apiSecret } = config;
  const params = { public_id: publicId, invalidate: 'true', timestamp: Math.floor(Date.now() / 1000) };
  const body = new URLSearchParams({ ...params, api_key: apiKey, signature: signParams(params, apiSecret) });
  let result;
  try {
    const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/destroy`, {
      method: 'POST', body, signal: AbortSignal.timeout(timeoutMs),
    });
    result = response.ok ? (await response.json())?.result : null;
  } catch {
    result = null; // Mạng lỗi, quá giờ hay phản hồi không phải JSON: xử lý như lỗi bên dưới.
  }
  if (result !== 'ok' && result !== 'not found') {
    throw httpError(502, 'Chưa xóa được ảnh trên máy chủ ảnh. Ảnh đại diện vẫn giữ nguyên, vui lòng thử lại sau.', errorCodes.AVATAR_DELETE_FAILED);
  }
}

module.exports = {
  signParams, avatarFolder, avatarPublicId, cloudinaryConfig, uploadSignature, responseSignature, isGenuineUpload, avatarDeliveryUrl,
  destroyImage,
};
