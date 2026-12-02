// Ảnh đại diện (P29): hình có sẵn, ký tải lên Cloudinary, xác nhận chữ ký phản hồi, xóa ảnh, Super Admin gỡ ảnh.
// Chạy trên MongoDB replica set trong bộ nhớ (tests/helpers), không đụng database thật và không gọi Cloudinary thật:
// mọi request tới api.cloudinary.com bị chặn bằng fetch giả.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = 'isolated-avatar-test-secret';
// Tài khoản Cloudinary giả cho test; secret này chỉ dùng để kiểm cách ký, không có thật.
const CLOUD = { name: 'runfurther-test', key: '111122223333', secret: 'test-secret-khong-co-that' };
process.env.CLOUDINARY_CLOUD_NAME = CLOUD.name;
process.env.CLOUDINARY_API_KEY = CLOUD.key;
process.env.CLOUDINARY_API_SECRET = CLOUD.secret;

const { app } = require('../../src/backend/server');
const User = require('../../src/backend/models/User');
const { AVATAR_PRESETS } = require('../../src/lib/avatarPresets.cjs');
const { signParams, avatarFolder } = require('../../src/backend/services/cloudinary');
const { createBackendHarness } = require('../helpers/backendHarness');
const { yearsAgo } = require('../helpers/dates');

const http = require('node:http');

const harness = createBackendHarness({ app, dbName: 'runfurther_avatar' });
const { createUser } = harness;
const ADULT_DOB = '1995-03-10';

// server.js giới hạn chung 30 lượt mỗi phút mỗi IP cho mọi đường /api/auth, mà file này gọi nhiều hơn thế trong một
// phút. Vì vậy mỗi người dùng (và mỗi lượt khách chưa đăng nhập) gửi từ một địa chỉ loopback riêng 127.0.x.y, giống
// thực tế mỗi người một IP; giới hạn của production giữ nguyên.
const clientIps = new Map();
let nextIp = 2;
function ipOf(user) {
  const key = user?.id ?? `khach-${nextIp}`;
  if (!clientIps.has(key)) { clientIps.set(key, `127.0.${Math.floor(nextIp / 250)}.${(nextIp % 250) + 2}`); nextIp += 1; }
  return clientIps.get(key);
}
function request(apiPath, { method = 'GET', body, as } = {}) {
  const url = new URL(harness.baseUrl() + apiPath);
  const payload = body === undefined ? null : JSON.stringify(body);
  const headers = { 'Content-Type': 'application/json', ...(as ? { Authorization: `Bearer ${as.token}` } : {}) };
  return new Promise((resolve, reject) => {
    const req = http.request({ host: url.hostname, port: url.port, path: url.pathname + url.search, method, headers, localAddress: ipOf(as) }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(payload ?? undefined);
  });
}
const askSignature = (user, body = {}) => request('/auth/me/avatar/signature', { method: 'POST', body, as: user });

// Chặn mặc định mọi request tới api.cloudinary.com (kể cả lần dọn ảnh mồ côi chạy ngầm khi chọn hình có sẵn hay xóa
// ảnh): trả "not found" giả, không bao giờ ra mạng. Từng test muốn phản hồi khác thì dùng withFakeCloudinary.
const strayCloudinaryCalls = [];
before(async () => {
  await harness.start();
  const harnessFetch = global.fetch;
  global.fetch = async (input, options = {}) => {
    if (String(input).startsWith('https://api.cloudinary.com/')) {
      strayCloudinaryCalls.push(String(input));
      return Response.json({ result: 'not found' });
    }
    return harnessFetch(input, options);
  };
});
after(() => harness.stop());

test('tài khoản mới chưa có ảnh: avatar là null, /auth/me trả avatarUrl null', async () => {
  const user = await createUser();
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar ?? null, null);
  const me = await request('/auth/me', { as: user });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.avatarUrl, null);
  assert.equal(me.body.user.avatar, null);
});

test('chưa đăng nhập thì không chọn được hình có sẵn (401)', async () => {
  const res = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId: AVATAR_PRESETS[0].id } });
  assert.equal(res.status, 401);
});

test('chọn hình có sẵn trong danh sách thì lưu mã hình, trả đường dẫn /avatars/<mã>.svg', async () => {
  const user = await createUser();
  const presetId = AVATAR_PRESETS[2].id;
  const res = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId }, as: user });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.avatarUrl, `/avatars/${presetId}.svg`);
  assert.deepEqual(res.body.user.avatar, { kind: 'preset', presetId });

  const me = await request('/auth/me', { as: user });
  assert.equal(me.body.user.avatarUrl, `/avatars/${presetId}.svg`);

  // DB chỉ giữ loại và mã hình: không có file, không có Buffer, không có đường dẫn ảnh của Cloudinary.
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar.kind, 'preset');
  assert.equal(stored.avatar.presetId, presetId);
  assert.ok(stored.avatar.updatedAt instanceof Date);
  for (const value of Object.values(stored.avatar)) assert.ok(!Buffer.isBuffer(value) && !(value?._bsontype === 'Binary'));
  assert.equal(stored.avatar.publicId, undefined);
});

test('mã hình ngoài danh sách trắng thì 400 và không đổi gì', async () => {
  const user = await createUser();
  for (const presetId of ['../../etc/passwd', 'khong-co', '', 123, null, '__proto__', 'constructor', `${AVATAR_PRESETS[0].id}.svg`]) {
    const res = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId }, as: user });
    assert.equal(res.status, 400, JSON.stringify(presetId));
    assert.equal(res.body.code, 'AVATAR_INVALID');
  }
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar ?? null, null);
});

test('bộ hình có sẵn: 12 mã khác nhau, có nhãn tiếng Việt, mỗi mã có file SVG không chứa script', () => {
  assert.equal(AVATAR_PRESETS.length, 12);
  assert.equal(new Set(AVATAR_PRESETS.map(p => p.id)).size, 12);
  for (const { id, label } of AVATAR_PRESETS) {
    assert.match(id, /^[a-z0-9-]+$/);
    assert.ok(label.trim().length > 2, id);
    const svg = fs.readFileSync(path.join(__dirname, '../../public/avatars', `${id}.svg`), 'utf8');
    assert.match(svg, /^<svg[\s>]/);
    assert.doesNotMatch(svg, /<script|on\w+=|href=["']?(?!#)/i, id);
  }
});

// ---------- Task 2: ký tải lên ----------

test('hàm ký khớp vector chính thức của Cloudinary: chỉ có timestamp', () => {
  // Tài liệu "Generating authentication signatures": secret abcd, timestamp 1315060510.
  assert.equal(signParams({ timestamp: 1315060510 }, 'abcd'), 'a21ad0f63beb4de2e5575204b79ab90bffb02c10');
});

test('hàm ký khớp vector chính thức của Cloudinary: nhiều tham số được sắp theo abc', () => {
  const params = { timestamp: 1315060510, public_id: 'sample_image', eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop' };
  assert.equal(signParams(params, 'abcd'), 'bfd09f95f331f558cbd1320e67aa8d488770583e');
});

test('hàm ký bỏ file, cloud_name, resource_type, api_key và signature khỏi chuỗi ký', () => {
  const params = { timestamp: 1315060510, file: 'data:...', cloud_name: 'demo', resource_type: 'image', api_key: '1234', signature: 'cu' };
  assert.equal(signParams(params, 'abcd'), 'a21ad0f63beb4de2e5575204b79ab90bffb02c10');
});

test('thư mục ảnh theo môi trường: production là avatars/, còn lại là dev/avatars/', () => {
  assert.equal(avatarFolder('production'), 'avatars');
  for (const env of ['development', 'test', undefined, '']) assert.equal(avatarFolder(env), 'dev/avatars');
});

test('chưa đăng nhập thì không xin được chữ ký tải lên (401)', async () => {
  const res = await request('/auth/me/avatar/signature', { method: 'POST', body: {} });
  assert.equal(res.status, 401);
});

test('chữ ký tải lên do server chọn đủ tham số cố định, ký đúng và không lộ secret', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const before = Math.floor(Date.now() / 1000);
  const res = await askSignature(user);
  assert.equal(res.status, 200);
  assert.equal(res.body.uploadUrl, `https://api.cloudinary.com/v1_1/${CLOUD.name}/image/upload`);
  const { fields } = res.body;
  assert.equal(fields.api_key, CLOUD.key);
  assert.equal(fields.public_id, `dev/avatars/${user.id}`);
  assert.equal(fields.overwrite, 'true');
  assert.equal(fields.invalidate, 'true');
  assert.equal(fields.allowed_formats, 'jpg,png,webp');
  assert.equal(fields.transformation, 'c_limit,w_1024,h_1024');
  assert.ok(fields.timestamp >= before && fields.timestamp <= before + 5);
  // Ký lại độc lập theo đúng quy tắc của tài liệu (không dùng hàm của server) để so.
  const { api_key: _key, signature, ...signed } = fields;
  const expected = require('node:crypto').createHash('sha1')
    .update(Object.keys(signed).sort().map(k => `${k}=${signed[k]}`).join('&') + CLOUD.secret).digest('hex');
  assert.equal(signature, expected);
  assert.ok(!JSON.stringify(res.body).includes(CLOUD.secret));
});

test('người dùng không xin được chữ ký cho public_id, thư mục hay biến đổi khác', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const other = await createUser({ dob: ADULT_DOB });
  const res = await askSignature(user, {
    public_id: `dev/avatars/${other.id}`, folder: 'avatars', transformation: '', allowed_formats: 'svg,html', overwrite: 'false', eager: 'w_10',
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.fields.public_id, `dev/avatars/${user.id}`);
  assert.equal(res.body.fields.allowed_formats, 'jpg,png,webp');
  assert.equal(res.body.fields.overwrite, 'true');
  assert.equal(res.body.fields.transformation, 'c_limit,w_1024,h_1024');
  assert.deepEqual(Object.keys(res.body.fields).sort(),
    ['allowed_formats', 'api_key', 'invalidate', 'overwrite', 'public_id', 'signature', 'timestamp', 'transformation']);
});

test('thiếu biến CLOUDINARY_* thì báo tải ảnh tạm tắt (503), không ký bằng secret rỗng', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const saved = process.env.CLOUDINARY_API_SECRET;
  delete process.env.CLOUDINARY_API_SECRET;
  try {
    const res = await askSignature(user);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'AVATAR_UPLOAD_UNAVAILABLE');
  } finally { process.env.CLOUDINARY_API_SECRET = saved; }
});

test('mỗi tài khoản xin tối đa 10 chữ ký mỗi giờ, lần thứ 11 bị 429', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  for (let i = 0; i < 10; i += 1) assert.equal((await askSignature(user)).status, 200);
  assert.equal((await askSignature(user)).status, 429);
  // Tài khoản khác không bị ảnh hưởng.
  assert.equal((await askSignature(await createUser({ dob: ADULT_DOB }))).status, 200);
});

test('dưới 16 tuổi: lần tải đầu phải tick "Bố mẹ đã biết", server lưu thời điểm tick', async () => {
  const kid = await createUser({ dob: yearsAgo(12) });
  const denied = await askSignature(kid);
  assert.equal(denied.status, 400);
  assert.equal(denied.body.code, 'AVATAR_GUARDIAN_REQUIRED');
  assert.equal((await askSignature(kid, { guardianAck: 'true' })).status, 400, 'chỉ nhận đúng true');

  const ok = await askSignature(kid, { guardianAck: true });
  assert.equal(ok.status, 200);
  const stored = await User.findById(kid.id).lean();
  assert.ok(stored.avatarGuardianAckAt instanceof Date);
  // Đã tick một lần thì các lần sau không hỏi lại.
  assert.equal((await askSignature(kid)).status, 200);
  const me = await request('/auth/me', { as: kid });
  assert.ok(me.body.user.avatarGuardianAckAt);
});

test('từ 16 tuổi trở lên không cần tick, và không lưu thời điểm tick', async () => {
  const user = await createUser({ dob: yearsAgo(16) });
  assert.equal((await askSignature(user)).status, 200);
  assert.equal((await User.findById(user.id).lean()).avatarGuardianAckAt ?? null, null);
});

// ---------- Task 3: xác nhận sau khi tải ----------

const crypto = require('node:crypto');
const { responseSignature } = require('../../src/backend/services/cloudinary');
// Chữ ký Cloudinary gửi kèm phản hồi tải lên, tính độc lập theo tài liệu "Verifying signatures in the JSON response".
const cloudSigned = (publicId, version, secret = CLOUD.secret) =>
  crypto.createHash('sha1').update(`public_id=${publicId}&version=${version}${secret}`).digest('hex');
const confirmUpload = (user, body) => request('/auth/me/avatar', { method: 'PUT', body, as: user });
const ownUpload = (user, version) => ({ public_id: `dev/avatars/${user.id}`, version, signature: cloudSigned(`dev/avatars/${user.id}`, version) });

// Trang "Verifying signatures in the JSON response" (đọc 12-02) ghi chuỗi đưa vào SHA-1 là
// "public_id=sample&version=1315060510abcd" nhưng in kết quả b4ad47fb…, mà SHA-1 của đúng chuỗi đó là 912d90b6…: con số
// in trong tài liệu sai, chuỗi thì đúng. Vì vậy test neo chữ ký phản hồi vào quy tắc ký chung (đã khớp 2 vector chính
// thức ở trên) và vào chuỗi in trong tài liệu; chữ ký phản hồi thật của Cloudinary được kiểm ở tiêu chí "Cloudinary thật".
test('chữ ký phản hồi theo đúng quy tắc ký chung của Cloudinary với public_id và version', () => {
  assert.equal(responseSignature('sample', 1315060510, 'abcd'), signParams({ version: 1315060510, public_id: 'sample' }, 'abcd'));
  assert.equal(responseSignature('sample', 1315060510, 'abcd'), '912d90b6fe28aa6820cf928bc440a65a0f36e002');
});

test('chưa đăng nhập thì không xác nhận được ảnh (401)', async () => {
  const res = await request('/auth/me/avatar', { method: 'PUT', body: { public_id: 'dev/avatars/x', version: 1, signature: 'x' } });
  assert.equal(res.status, 401);
});

test('phản hồi đúng chữ ký thì lưu mã ảnh, số phiên bản và trả URL đã cắt vuông quanh mặt', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const res = await confirmUpload(user, ownUpload(user, 1733100000));
  assert.equal(res.status, 200);
  assert.equal(res.body.user.avatarUrl,
    `https://res.cloudinary.com/${CLOUD.name}/image/upload/c_fill,g_face,w_256,h_256,f_auto,q_auto/v1733100000/dev/avatars/${user.id}`);
  assert.deepEqual(res.body.user.avatar, { kind: 'upload' });
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar.kind, 'upload');
  assert.equal(stored.avatar.publicId, `dev/avatars/${user.id}`);
  assert.equal(stored.avatar.version, 1733100000);
  assert.equal(stored.avatarMaxVersion, 1733100000);
  // Đổi ảnh: phiên bản mới hơn thì thay.
  assert.equal((await confirmUpload(user, ownUpload(user, 1733100500))).status, 200);
  assert.equal((await User.findById(user.id).lean()).avatar.version, 1733100500);
});

test('public_id không phải <thư mục>/<userId của mình> thì 403, kể cả chữ ký đúng', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const other = await createUser({ dob: ADULT_DOB });
  for (const publicId of [`dev/avatars/${other.id}`, `avatars/${user.id}`, `dev/avatars/${user.id}/x`, user.id, `dev/avatars/${user.id} `]) {
    const res = await confirmUpload(user, { public_id: publicId, version: 1733100000, signature: cloudSigned(publicId, 1733100000) });
    assert.equal(res.status, 403, publicId);
    assert.equal(res.body.code, 'AVATAR_FORBIDDEN');
  }
  assert.equal((await User.findById(user.id).lean()).avatar ?? null, null);
});

test('chữ ký sai, thiếu hay sai độ dài thì 400 và không lưu gì', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const good = ownUpload(user, 1733100000);
  const flipped = good.signature.slice(0, -1) + (good.signature.endsWith('0') ? '1' : '0');
  const forged = [
    flipped,
    good.signature.slice(0, 20),
    good.signature + '00',
    good.signature.toUpperCase(),
    cloudSigned(good.public_id, 1733100000, 'secret-khac'),
    cloudSigned(good.public_id, 1733100001),
    '',
    undefined,
    ['a'],
  ];
  for (const signature of forged) {
    const res = await confirmUpload(user, { ...good, signature });
    assert.equal(res.status, 400, JSON.stringify(signature));
    assert.equal(res.body.code, 'AVATAR_SIGNATURE_INVALID');
  }
  assert.equal((await User.findById(user.id).lean()).avatar ?? null, null);
});

test('version phải là số nguyên dương, không nhận chuỗi hay số lẻ', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  for (const version of ['1733100000', 0, -5, 1.5, null, undefined, Number.MAX_SAFE_INTEGER + 2]) {
    const res = await confirmUpload(user, { ...ownUpload(user, version), version });
    assert.equal(res.status, 400, String(version));
    assert.equal(res.body.code, 'AVATAR_INVALID');
  }
});

test('gửi lại phản hồi cũ sau khi ảnh bị gỡ thì 409; ảnh mới hơn vẫn nhận', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const old = ownUpload(user, 1733100000);
  assert.equal((await confirmUpload(user, old)).status, 200);
  // Super Admin gỡ ảnh (task 5 làm qua API; ở đây đặt thẳng DB): avatar về null, mốc phiên bản lớn nhất vẫn giữ.
  await User.updateOne({ _id: user.id }, { $set: { avatar: null } });
  for (const replay of [old, ownUpload(user, 1733099999)]) {
    const res = await confirmUpload(user, replay);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'AVATAR_STALE');
  }
  assert.equal((await User.findById(user.id).lean()).avatar, null);
  assert.equal((await confirmUpload(user, ownUpload(user, 1733100001))).status, 200);
});

// ---------- Task 4: xóa ảnh ----------

/**
 * Thay fetch trong lúc chạy `run`: request tới api.cloudinary.com nhận phản hồi `reply` (hàm hoặc giá trị), request khác
 * đi tiếp như cũ. Trả danh sách request Cloudinary đã nhận, đọc sẵn body dạng form.
 */
async function withFakeCloudinary(reply, run) {
  const original = global.fetch;
  const calls = [];
  global.fetch = async (input, options = {}) => {
    const url = String(input);
    if (!url.startsWith('https://api.cloudinary.com/')) return original(input, options);
    calls.push({ url, method: options.method, form: Object.fromEntries(new URLSearchParams(String(options.body))) });
    const answer = typeof reply === 'function' ? await reply() : reply;
    return answer instanceof Response ? answer : Response.json(answer);
  };
  try { await run(); } finally { global.fetch = original; }
  return calls;
}
const removeAvatar = user => request('/auth/me/avatar', { method: 'DELETE', as: user });
async function userWithUpload(version = 1733200000) {
  const user = await createUser({ dob: ADULT_DOB });
  assert.equal((await confirmUpload(user, ownUpload(user, version))).status, 200);
  return user;
}

test('chưa đăng nhập thì không xóa được ảnh (401)', async () => {
  assert.equal((await request('/auth/me/avatar', { method: 'DELETE' })).status, 401);
});

test('xóa ảnh tự tải: gọi destroy có ký kèm invalidate=true, rồi mới đặt avatar về null', async () => {
  const user = await userWithUpload();
  let res;
  const calls = await withFakeCloudinary({ result: 'ok' }, async () => { res = await removeAvatar(user); });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.avatarUrl, null);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url, `https://api.cloudinary.com/v1_1/${CLOUD.name}/image/destroy`);
  assert.equal(call.method, 'POST');
  assert.equal(call.form.public_id, `dev/avatars/${user.id}`);
  assert.equal(call.form.invalidate, 'true');
  assert.equal(call.form.api_key, CLOUD.key);
  const expected = crypto.createHash('sha1')
    .update(`invalidate=true&public_id=dev/avatars/${user.id}&timestamp=${call.form.timestamp}${CLOUD.secret}`).digest('hex');
  assert.equal(call.form.signature, expected);
  assert.ok(!JSON.stringify(call).includes(CLOUD.secret), 'secret không được gửi đi');
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar, null);
  assert.equal(stored.avatarMaxVersion, 1733200000, 'mốc phiên bản giữ lại để chặn gửi lại phản hồi cũ');
  // Phản hồi tải lên cũ không dựng lại được ảnh đã xóa.
  assert.equal((await confirmUpload(user, ownUpload(user, 1733200000))).status, 409);
});

test('Cloudinary báo ảnh không còn (not found) thì vẫn coi là đã xóa', async () => {
  const user = await userWithUpload();
  let res;
  await withFakeCloudinary({ result: 'not found' }, async () => { res = await removeAvatar(user); });
  assert.equal(res.status, 200);
  assert.equal((await User.findById(user.id).lean()).avatar, null);
});

test('Cloudinary lỗi thì trả 502 rõ ràng, không âm thầm xóa trường trong DB', async () => {
  const replies = [
    () => new Response('loi', { status: 500 }),
    { error: { message: 'Invalid Signature' } },
    { result: 'error' },
    () => { throw new TypeError('fetch failed'); },
  ];
  for (const reply of replies) {
    const user = await userWithUpload();
    let res;
    await withFakeCloudinary(reply, async () => { res = await removeAvatar(user); });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'AVATAR_DELETE_FAILED');
    assert.equal((await User.findById(user.id).lean()).avatar.kind, 'upload');
  }
});

// Sửa sau code-review: trình duyệt ghi lên mã ảnh cố định trước bước xác nhận, nên nếu xác nhận hỏng (mạng đứt, đóng
// tab) thì ảnh nằm trên Cloudinary mà DB vẫn null. Vì vậy khi DB không có ảnh tự tải, server vẫn thử xóa mã ảnh cố
// định; lần dọn này không bắt buộc thành công, để xóa hay chọn hình có sẵn vẫn chạy khi Cloudinary lỗi hay chưa cấu hình.
test('DB không có ảnh tự tải: xóa hay chọn hình có sẵn vẫn dọn ảnh mồ côi ở mã ảnh cố định, lỗi Cloudinary không chặn', async () => {
  const orphan = await createUser({ dob: ADULT_DOB }); // đã tải lên Cloudinary nhưng bước xác nhận chưa từng chạy
  let res;
  const calls = await withFakeCloudinary({ result: 'ok' }, async () => { res = await removeAvatar(orphan); });
  assert.equal(res.status, 200);
  assert.equal(res.body.user.avatarUrl, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].form.public_id, `dev/avatars/${orphan.id}`);
  assert.equal(calls[0].form.invalidate, 'true');

  const withPreset = await createUser({ dob: ADULT_DOB });
  await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId: AVATAR_PRESETS[0].id }, as: withPreset });
  const presetCalls = await withFakeCloudinary(() => new Response('loi', { status: 500 }), async () => { res = await removeAvatar(withPreset); });
  assert.equal(presetCalls.length, 1);
  assert.equal(res.status, 200, 'lần dọn mồ côi lỗi không được chặn việc xóa hình có sẵn');
  assert.equal((await User.findById(withPreset.id).lean()).avatar, null);

  // Chưa cấu hình Cloudinary: vẫn chọn được hình có sẵn khi không có ảnh tự tải.
  const saved = process.env.CLOUDINARY_API_SECRET;
  delete process.env.CLOUDINARY_API_SECRET;
  try {
    const chosen = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId: AVATAR_PRESETS[3].id }, as: orphan });
    assert.equal(chosen.status, 200);
  } finally { process.env.CLOUDINARY_API_SECRET = saved; }
});

test('chưa cấu hình Cloudinary mà đang có ảnh tự tải: báo chưa xóa được ảnh, không bảo "vẫn chọn được hình có sẵn"', async () => {
  const user = await userWithUpload();
  const saved = process.env.CLOUDINARY_API_SECRET;
  delete process.env.CLOUDINARY_API_SECRET;
  try {
    const res = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId: AVATAR_PRESETS[0].id }, as: user });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'AVATAR_DELETE_FAILED');
    assert.doesNotMatch(res.body.message, /vẫn chọn được hình có sẵn/);
    assert.match(res.body.message, /chưa xóa được ảnh/i);
  } finally { process.env.CLOUDINARY_API_SECRET = saved; }
  assert.equal((await User.findById(user.id).lean()).avatar.kind, 'upload');
});

test('đang có ảnh tự tải mà chọn hình có sẵn thì ảnh cũ trên Cloudinary bị xóa trước', async () => {
  const user = await userWithUpload();
  const presetId = AVATAR_PRESETS[1].id;
  const choose = () => request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId }, as: user });
  let failed;
  await withFakeCloudinary({ error: { message: 'loi' } }, async () => { failed = await choose(); });
  assert.equal(failed.status, 502);
  assert.equal((await User.findById(user.id).lean()).avatar.kind, 'upload');

  let ok;
  const calls = await withFakeCloudinary({ result: 'ok' }, async () => { ok = await choose(); });
  assert.equal(ok.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].form.public_id, `dev/avatars/${user.id}`);
  assert.equal(ok.body.user.avatarUrl, `/avatars/${presetId}.svg`);
});

// ---------- Task 5: Super Admin gỡ ảnh không phù hợp ----------

const adminRemove = (admin, target) => request(`/admin/platform/users/${target.id}/avatar`, { method: 'DELETE', as: admin });
const findInAdminList = async (admin, user) => (await request(`/admin/platform/users?q=${encodeURIComponent(user.email)}`, { as: admin })).body.users[0];

test('chỉ Super Admin gỡ được ảnh người khác', async () => {
  const target = await userWithUpload();
  for (const role of ['RUNNER', 'ORGANIZER']) {
    const res = await adminRemove(await createUser({ role, dob: ADULT_DOB }), target);
    assert.equal(res.status, 403, role);
  }
  assert.equal((await User.findById(target.id).lean()).avatar.kind, 'upload');
});

test('Super Admin gỡ ảnh: xóa trên Cloudinary, avatar về null, ghi ai gỡ và lúc nào; phản hồi cũ không dựng lại được', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  const target = await userWithUpload(1733300000);
  const before = await findInAdminList(admin, target);
  assert.match(before.avatarUrl, /^https:\/\/res\.cloudinary\.com\/.+\/dev\/avatars\//);
  assert.equal(before.avatarKind, 'upload');

  let res;
  const calls = await withFakeCloudinary({ result: 'ok' }, async () => { res = await adminRemove(admin, target); });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].form.public_id, `dev/avatars/${target.id}`);
  assert.equal(calls[0].form.invalidate, 'true');
  assert.equal(res.body.user.avatarUrl, null);
  assert.ok(res.body.user.avatarRemovedAt);

  const stored = await User.findById(target.id).lean();
  assert.equal(stored.avatar, null);
  assert.equal(String(stored.avatarRemovedBy), admin.id);
  assert.ok(stored.avatarRemovedAt instanceof Date);
  // Người bị gỡ gửi lại đúng phản hồi tải lên cũ (chữ ký vẫn đúng) cũng không lấy lại được ảnh.
  assert.equal((await confirmUpload(target, ownUpload(target, 1733300000))).status, 409);
});

test('không gỡ được ảnh của chính mình hay của Super Admin khác qua trang quản trị', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  const otherAdmin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  for (const target of [admin, otherAdmin]) {
    await User.updateOne({ _id: target.id }, { $set: { avatar: { kind: 'upload', publicId: `dev/avatars/${target.id}`, version: 5, updatedAt: new Date() } } });
    const calls = await withFakeCloudinary({ result: 'ok' }, async () => {
      const res = await adminRemove(admin, target);
      assert.equal(res.status, 403);
      assert.equal(res.body.code, 'USER_ADMIN_FORBIDDEN');
    });
    assert.equal(calls.length, 0);
  }
});

test('chỉ gỡ được ảnh tự tải; hình có sẵn hay chưa có ảnh thì 409, không gọi Cloudinary', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  const withPreset = await createUser({ dob: ADULT_DOB });
  await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId: AVATAR_PRESETS[0].id }, as: withPreset });
  const empty = await createUser({ dob: ADULT_DOB });
  const calls = await withFakeCloudinary({ result: 'ok' }, async () => {
    for (const target of [withPreset, empty]) {
      const res = await adminRemove(admin, target);
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'AVATAR_NOTHING_TO_REMOVE');
    }
  });
  assert.equal(calls.length, 0);
  assert.equal((await User.findById(withPreset.id).lean()).avatar.kind, 'preset');
});

test('Cloudinary lỗi khi Super Admin gỡ thì 502, ảnh và nhật ký gỡ giữ nguyên', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  const target = await userWithUpload();
  let res;
  await withFakeCloudinary(() => new Response('loi', { status: 503 }), async () => { res = await adminRemove(admin, target); });
  assert.equal(res.status, 502);
  const stored = await User.findById(target.id).lean();
  assert.equal(stored.avatar.kind, 'upload');
  assert.equal(stored.avatarRemovedBy ?? null, null);
});

// ---------- Task 6: mọi nơi hiện người dùng đều trả avatarUrl ----------

const { createChatFixtures } = require('../helpers/chatFixtures');
const { createProfileWithHandle } = require('../../src/backend/services/communityHandle');
const { avatarDeliveryUrl } = require('../../src/backend/services/cloudinary');
const { PROFILE_CONSENT, CONSENT_HISTORY } = require('../../src/lib/communityConsent.cjs');
const { member } = createChatFixtures(harness);

// Mọi object trong phản hồi có displayName đúng tên người cần tìm (tác giả, người báo cáo, người kia trong chat…).
function peopleNamed(value, name, found = []) {
  if (Array.isArray(value)) value.forEach(item => peopleNamed(item, name, found));
  else if (value && typeof value === 'object') {
    if (value.displayName === name) found.push(value);
    Object.values(value).forEach(item => peopleNamed(item, name, found));
  }
  return found;
}
function assertAvatarEverywhere(body, person, url, where) {
  const found = peopleNamed(body, person.fullName);
  assert.ok(found.length > 0, `${where}: không thấy ${person.fullName} trong phản hồi`);
  for (const item of found) assert.equal(item.avatarUrl, url, where);
}

test('hồ sơ cộng đồng, bài đăng, bình luận, báo cáo và chat đều trả avatarUrl của người có ảnh', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  const a = await member({ fullName: 'Ảnh Đại Diện' });
  const b = await member({ fullName: 'Bạn Đồng Hành' });
  await User.updateOne({ _id: a.id }, { $set: { avatar: { kind: 'upload', publicId: `dev/avatars/${a.id}`, version: 1733400000, updatedAt: new Date() } } });
  const url = avatarDeliveryUrl(`dev/avatars/${a.id}`, 1733400000);

  assertAvatarEverywhere((await request('/community/profiles', { as: b })).body, a, url, 'danh sách hồ sơ');
  assertAvatarEverywhere((await request(`/community/profiles/${a.handle}`, { as: b })).body, a, url, 'trang hồ sơ');

  const postA = await request('/posts', { method: 'POST', as: a, body: { text: 'Sáng nay chạy 10K' } });
  assert.equal(postA.status, 201);
  const postId = postA.body.post.id;
  assertAvatarEverywhere(postA.body, a, url, 'bài vừa đăng');
  assertAvatarEverywhere((await request('/posts', { as: b })).body, a, url, 'bảng tin');
  const commentA = await request(`/posts/${postId}/comments`, { method: 'POST', as: a, body: { text: 'Cảm ơn mọi người' } });
  assert.equal(commentA.status, 201);
  assertAvatarEverywhere((await request(`/posts/${postId}/comments`, { as: b })).body, a, url, 'bình luận');
  const postB = await request('/posts', { method: 'POST', as: b, body: { text: 'Bài cần báo cáo' } });
  assert.equal((await request(`/posts/${postB.body.post.id}/report`, { method: 'POST', as: a, body: { reason: 'SPAM' } })).status, 201);
  assertAvatarEverywhere((await request('/posts/admin/reports', { as: admin })).body, a, url, 'báo cáo bài đăng');

  const invited = await request('/chat/invites', { method: 'POST', as: b, body: { handle: a.handle, text: 'chào', clientMessageId: crypto.randomUUID() } });
  const conversationId = invited.body.conversation.id;
  assertAvatarEverywhere(invited.body, a, url, 'lời mời chat');
  assert.equal((await request(`/chat/conversations/${conversationId}/accept`, { method: 'POST', as: a })).status, 200);
  assertAvatarEverywhere((await request('/chat/conversations', { as: b })).body, a, url, 'danh sách chat');
  assertAvatarEverywhere((await request(`/chat/conversations/${conversationId}`, { as: b })).body, a, url, 'một cuộc chat');
  const sent = await request(`/chat/conversations/${conversationId}/messages`, { method: 'POST', as: b, body: { text: 'tin cần báo cáo', clientMessageId: crypto.randomUUID() } });
  assert.equal((await request(`/chat/conversations/${conversationId}/reports`, { method: 'POST', as: a, body: { seq: sent.body.message.seq, reason: 'SPAM' } })).status, 201);
  assertAvatarEverywhere((await request('/chat/admin/reports', { as: admin })).body, a, url, 'báo cáo chat');
  assert.equal((await request(`/chat/conversations/${conversationId}/block`, { method: 'POST', as: b })).status, 204);
  assertAvatarEverywhere((await request('/chat/blocks', { as: b })).body, a, url, 'danh sách đã chặn');

  // Người chưa có ảnh: avatarUrl là null chứ không thiếu khóa, để giao diện quay về chữ viết tắt. Xem bằng người thứ ba,
  // vì b vừa chặn a nên a không còn thấy b trong danh sách.
  const plain = peopleNamed((await request('/community/profiles', { as: await member() })).body, b.fullName);
  assert.ok(plain.length > 0);
  for (const item of plain) assert.equal(item.avatarUrl, null);
});

test('văn bản đồng ý hồ sơ mới (profile-v2) nêu ảnh đại diện; profile-v1 giữ nguyên trong lịch sử', () => {
  assert.equal(PROFILE_CONSENT.version, 'profile-v2');
  assert.match(PROFILE_CONSENT.text, /ảnh đại diện/);
  const v1 = CONSENT_HISTORY.find(c => c.version === 'profile-v1');
  assert.ok(v1, 'profile-v1 vẫn còn trong lịch sử');
  assert.match(v1.text, /màu avatar/);
  assert.deepEqual(CONSENT_HISTORY.map(c => c.version), ['profile-v1', 'chat-v1', 'profile-v2']);
});

test('người không có hồ sơ cộng đồng: người khác trong chat không thấy ảnh đại diện của họ (đúng lời hứa ở profile-v2)', async () => {
  const noProfile = await member({ profile: false, fullName: 'Chưa Bật Hồ Sơ' });
  const friend = await member({ fullName: 'Bạn Có Hồ Sơ' });
  await User.updateOne({ _id: noProfile.id }, { $set: { avatar: { kind: 'upload', publicId: `dev/avatars/${noProfile.id}`, version: 1733500000, updatedAt: new Date() } } });
  const invited = await request('/chat/invites', { method: 'POST', as: noProfile, body: { handle: friend.handle, text: 'chào', clientMessageId: crypto.randomUUID() } });
  assert.equal(invited.status, 201);
  const seen = peopleNamed((await request('/chat/conversations?box=invites', { as: friend })).body, 'Chưa Bật Hồ Sơ');
  assert.ok(seen.length > 0);
  for (const item of seen) assert.equal(item.avatarUrl, null);
  // Bật hồ sơ rồi thì ảnh mới hiện.
  await createProfileWithHandle({ userId: noProfile.id, consentAt: new Date(), consentVersion: 'profile-v2' }, 'Chưa Bật Hồ Sơ');
  const after = peopleNamed((await request('/chat/conversations?box=invites', { as: friend })).body, 'Chưa Bật Hồ Sơ');
  for (const item of after) assert.equal(item.avatarUrl, avatarDeliveryUrl(`dev/avatars/${noProfile.id}`, 1733500000));
});
