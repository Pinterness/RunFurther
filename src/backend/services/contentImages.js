const { randomBytes } = require('node:crypto');
const sharp = require('sharp');
const ContentImage = require('../models/ContentImage');
const { cloudinaryConfig, signParams } = require('./cloudinary');
const { assert, httpError } = require('../lib/errors');

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_DATA_LENGTH = Math.ceil(MAX_BYTES / 3) * 4;
const KINDS = new Set(['posts', 'marketplace']);
const IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp']);
const folder = kind => (process.env.NODE_ENV === 'production' ? '' : 'dev/') + kind;
const deliveryType = kind => kind === 'posts' ? 'authenticated' : 'upload';
const timestamp = () => Math.floor(Date.now() / 1000);
const apiUrl = (cloud, action) => 'https://api.cloudinary.com/v1_1/' + encodeURIComponent(cloud) + '/image/' + action;
const unavailable = () => httpError(503, 'Máy chủ ảnh đang tạm tắt. Bạn có thể đăng nội dung không kèm ảnh.');
const uploadFailed = () => httpError(502, 'Không tải được ảnh. Ảnh bạn chọn vẫn còn trong biểu mẫu.');

function config() {
  try { return cloudinaryConfig(); } catch { throw unavailable(); }
}

function signedFields(params, credentials) {
  return { ...params, api_key: credentials.apiKey, signature: signParams(params, credentials.apiSecret) };
}

async function normalizeImage(data) {
  const message = 'Chọn ảnh JPG, PNG hoặc WebP tối đa 2 MB.';
  assert(typeof data === 'string' && data.length <= MAX_DATA_LENGTH && data.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(data), 400, message);
  const bytes = Buffer.from(data, 'base64');
  assert(bytes.length <= MAX_BYTES, 400, message);
  try {
    const image = sharp(bytes, { limitInputPixels: 24_000_000 });
    const { format, pages } = await image.metadata();
    assert(IMAGE_FORMATS.has(format) && (!pages || pages === 1), 400, message);
    return await image.rotate().resize(1440, 1440, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  } catch {
    throw httpError(400, 'Không đọc được ảnh. Chọn một ảnh JPG, PNG hoặc WebP hợp lệ, tối đa 2 MB.');
  }
}

async function uploadContentImage(data, kind) {
  if (data === undefined || data === null) return null;
  if (!KINDS.has(kind)) throw new Error('Unexpected image kind');
  const credentials = config();
  const bytes = await normalizeImage(data);
  const publicId = folder(kind) + '/' + randomBytes(16).toString('hex');
  // Record first so we can retry cleanup if the upload or the following database transaction fails.
  await ContentImage.create({ publicId, kind, cleanupAt: new Date(Date.now() + 15 * 60_000) });
  const fields = signedFields({
    public_id: publicId, type: deliveryType(kind), overwrite: 'false', timestamp: timestamp(),
  }, credentials);
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  form.append('file', new Blob([bytes], { type: 'image/webp' }), 'image.webp');
  let asset;
  try {
    const response = await fetch(apiUrl(credentials.cloudName, 'upload'), {
      method: 'POST', body: form, signal: AbortSignal.timeout(15_000),
    });
    asset = response.ok ? await response.json() : null;
  } catch { throw uploadFailed(); }
  if (asset?.public_id !== publicId || asset.type !== deliveryType(kind) || asset.format !== 'webp' ||
      !Number.isSafeInteger(asset.version) || asset.version < 1) throw uploadFailed();
  return { publicId, version: asset.version };
}

async function attachImage(image, session) {
  if (!image) return;
  const { matchedCount } = await ContentImage.updateOne(
    { publicId: image.publicId, cleanupAt: { $gt: new Date() } }, { $set: { cleanupAt: null } }, { session },
  );
  if (!matchedCount) throw uploadFailed();
}

async function queueImageRemoval(publicIds, session) {
  if (!publicIds.length) return;
  await ContentImage.updateMany({ publicId: { $in: publicIds } }, { $set: { cleanupAt: new Date() } }, { session });
}

function marketplaceImageUrl(image) {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  if (!cloud || !image?.publicId) return null;
  return 'https://res.cloudinary.com/' + encodeURIComponent(cloud) + '/image/upload/v' + image.version + '/' + image.publicId + '.webp';
}

function postImageUrl(image) {
  if (!image?.publicId) return null;
  let credentials;
  try { credentials = config(); } catch { return null; }
  // Only returned after the post's existing authorization checks; the capability expires after 30 minutes.
  const now = timestamp();
  const query = new URLSearchParams(signedFields({
    public_id: image.publicId, format: 'webp', type: 'authenticated', timestamp: now, expires_at: now + 1800,
  }, credentials));
  return apiUrl(credentials.cloudName, 'download') + '?' + query;
}

async function cleanupImages() {
  const pending = await ContentImage.find({
    cleanupAt: { $type: 'date', $lte: new Date() },
    $or: Array.from(KINDS, kind => ({ kind, publicId: new RegExp('^' + folder(kind) + '/[a-f0-9]{32}$') })),
  }).sort({ cleanupAt: 1 }).limit(5).lean();
  if (!pending.length) return;
  const credentials = config();
  await Promise.all(pending.map(async ({ _id, publicId, kind }) => {
    try {
      const body = new URLSearchParams(signedFields({
        public_id: publicId, type: deliveryType(kind), invalidate: 'true', timestamp: timestamp(),
      }, credentials));
      const response = await fetch(apiUrl(credentials.cloudName, 'destroy'), { method: 'POST', body, signal: AbortSignal.timeout(10_000) });
      const result = response.ok && (await response.json()).result;
      if (result === 'ok' || result === 'not found') await ContentImage.deleteOne({ _id });
    } catch { /* Retry during the next cleanup run. */ }
  }));
}

module.exports = { attachImage, cleanupImages, marketplaceImageUrl, postImageUrl, queueImageRemoval, uploadContentImage };
