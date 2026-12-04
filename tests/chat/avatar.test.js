// Ảnh đại diện (P29): hình có sẵn, ký tải lên Cloudinary bằng mã ảnh ngẫu nhiên, xác nhận chữ ký phản hồi và kiểm ảnh
// thật qua Admin API, xóa ảnh, Super Admin gỡ ảnh. Chạy trên MongoDB replica set trong bộ nhớ (tests/helpers), không đụng
// database thật và không gọi Cloudinary thật: mọi request tới api.cloudinary.com đi vào Cloudinary giả bên dưới.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

process.env.JWT_SECRET = 'isolated-avatar-test-secret';
// Tài khoản Cloudinary giả cho test; secret này chỉ dùng để kiểm cách ký, không có thật.
const CLOUD = { name: 'runfurther-test', key: '111122223333', secret: 'test-secret-khong-co-that' };
process.env.CLOUDINARY_CLOUD_NAME = CLOUD.name;
process.env.CLOUDINARY_API_KEY = CLOUD.key;
process.env.CLOUDINARY_API_SECRET = CLOUD.secret;

const { app } = require('../../src/backend/server');
const User = require('../../src/backend/models/User');
const { AVATAR_PRESETS } = require('../../src/lib/avatarPresets.cjs');
const { signParams, avatarFolder, responseSignature, avatarDeliveryUrl } = require('../../src/backend/services/cloudinary');
const { createBackendHarness } = require('../helpers/backendHarness');
const { yearsAgo } = require('../helpers/dates');

const harness = createBackendHarness({ app, dbName: 'runfurther_avatar' });
const { createUser } = harness;
const ADULT_DOB = '1995-03-10';
const RANDOM_ID = /^dev\/avatars\/[0-9a-f]{32}$/;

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
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(payload ?? undefined);
  });
}
const askSignature = (user, body = {}) => request('/auth/me/avatar/signature', { method: 'POST', body, as: user });

// ---------- Cloudinary giả ----------
// assets: ảnh "đang có" trên Cloudinary giả, theo public_id, đúng các trường Admin API trả về.
// destroyReply: phản hồi của lệnh destroy (đổi tạm bằng withFakeCloudinary). calls: mọi request đã nhận.
const fake = { assets: new Map(), calls: [], destroyReply: () => ({ result: 'ok' }), lookupReply: null };
async function fakeCloudinary(url, options) {
  const method = options.method ?? 'GET';
  const call = { url, method, auth: options.headers?.Authorization ?? null, form: method === 'POST' ? Object.fromEntries(new URLSearchParams(String(options.body))) : null };
  fake.calls.push(call);
  if (method === 'POST' && url.endsWith('/image/destroy')) {
    const answer = await fake.destroyReply(call.form);
    if (answer instanceof Response) return answer;
    if (answer?.result === 'ok') fake.assets.delete(call.form.public_id);
    return Response.json(answer);
  }
  const lookup = /\/resources\/image\/upload\/(.+)$/.exec(url);
  if (method === 'GET' && lookup) {
    if (fake.lookupReply) return fake.lookupReply();
    const asset = fake.assets.get(decodeURIComponent(lookup[1]));
    return asset ? Response.json(asset) : Response.json({ error: { message: 'Resource not found' } }, { status: 404 });
  }
  return Response.json({ error: { message: 'request không mong đợi trong test' } }, { status: 500 });
}
/** Đổi tạm phản hồi destroy trong lúc chạy `run`; trả các lệnh destroy đã nhận (đọc sẵn body dạng form). */
async function withFakeCloudinary(reply, run) {
  const saved = fake.destroyReply;
  const from = fake.calls.length;
  fake.destroyReply = typeof reply === 'function' ? reply : () => reply;
  try { await run(); } finally { fake.destroyReply = saved; }
  return fake.calls.slice(from).filter(call => call.url.endsWith('/image/destroy'));
}
const destroysSince = from => fake.calls.slice(from).filter(call => call.url.endsWith('/image/destroy'));
const lookupsSince = from => fake.calls.slice(from).filter(call => call.method === 'GET');

before(async () => {
  await harness.start();
  const harnessFetch = global.fetch;
  global.fetch = (input, options = {}) => (String(input).startsWith('https://api.cloudinary.com/') ? fakeCloudinary(String(input), options) : harnessFetch(input, options));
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

test('chữ ký tải lên: mã ảnh ngẫu nhiên không chứa id người dùng, lưu làm mã đang chờ, overwrite=false, ký đúng, không lộ secret', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const before = Math.floor(Date.now() / 1000);
  const res = await askSignature(user);
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.body.uploadUrl, `https://api.cloudinary.com/v1_1/${CLOUD.name}/image/upload`);
  const { fields } = res.body;
  assert.match(fields.public_id, RANDOM_ID);
  assert.ok(!fields.public_id.includes(user.id), 'mã ảnh không được chứa id người dùng');
  assert.equal((await User.findById(user.id).lean()).avatarPendingId, fields.public_id);
  assert.equal(fields.api_key, CLOUD.key);
  assert.equal(fields.overwrite, 'false');
  assert.equal(fields.invalidate, 'true');
  assert.equal(fields.allowed_formats, 'jpg,png,webp');
  assert.equal(fields.transformation, 'c_limit,w_1024,h_1024');
  assert.ok(fields.timestamp >= before && fields.timestamp <= before + 5);
  // Ký lại độc lập theo đúng quy tắc của tài liệu (không dùng hàm của server) để so.
  const { api_key: _key, signature, ...signed } = fields;
  const expected = crypto.createHash('sha1').update(Object.keys(signed).sort().map(k => `${k}=${signed[k]}`).join('&') + CLOUD.secret).digest('hex');
  assert.equal(signature, expected);
  assert.ok(!JSON.stringify(res.body).includes(CLOUD.secret));
});

test('mỗi lần xin chữ ký là một mã mới; mã chờ cũ (có thể đã tải mà chưa xác nhận) bị dọn trên Cloudinary', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const first = (await askSignature(user)).body.fields.public_id;
  const from = fake.calls.length;
  const second = (await askSignature(user)).body.fields.public_id;
  assert.notEqual(first, second);
  assert.equal((await User.findById(user.id).lean()).avatarPendingId, second);
  assert.deepEqual(destroysSince(from).map(call => call.form.public_id), [first]);
});

test('người dùng không xin được chữ ký cho public_id, thư mục hay biến đổi khác', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const res = await askSignature(user, {
    public_id: 'dev/avatars/anh-cua-nguoi-khac', folder: 'avatars', transformation: '', allowed_formats: 'svg,html', overwrite: 'true', eager: 'w_10',
  });
  assert.equal(res.status, 200);
  assert.match(res.body.fields.public_id, RANDOM_ID);
  assert.equal(res.body.fields.allowed_formats, 'jpg,png,webp');
  assert.equal(res.body.fields.overwrite, 'false');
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
  assert.equal((await User.findById(user.id).lean()).avatarPendingId ?? null, null);
});

test('mỗi tài khoản xin tối đa 10 chữ ký mỗi giờ, lần thứ 11 bị 429', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  for (let i = 0; i < 10; i += 1) assert.equal((await askSignature(user)).status, 200);
  assert.equal((await askSignature(user)).status, 429);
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
  assert.ok((await User.findById(kid.id).lean()).avatarGuardianAckAt instanceof Date);
  assert.equal((await askSignature(kid)).status, 200);
  assert.ok((await request('/auth/me', { as: kid })).body.user.avatarGuardianAckAt);
});

test('từ 16 tuổi trở lên không cần tick, và không lưu thời điểm tick', async () => {
  const user = await createUser({ dob: yearsAgo(16) });
  assert.equal((await askSignature(user)).status, 200);
  assert.equal((await User.findById(user.id).lean()).avatarGuardianAckAt ?? null, null);
});

// ---------- Task 3: xác nhận sau khi tải ----------

// Chữ ký Cloudinary gửi kèm phản hồi tải lên, tính độc lập theo tài liệu "Verifying signatures in the JSON response".
const cloudSigned = (publicId, version, secret = CLOUD.secret) =>
  crypto.createHash('sha1').update(`public_id=${publicId}&version=${version}${secret}`).digest('hex');
const confirmUpload = (user, body) => request('/auth/me/avatar', { method: 'PUT', body, as: user });
let nextVersion = 1733100000;
/**
 * Mô phỏng trình duyệt tải ảnh: xin chữ ký (server cấp mã chờ), "tải" lên Cloudinary giả (ảnh có mặt trong Admin API
 * với các trường `asset`), rồi trả bộ phản hồi Cloudinary ký. Không gọi bước xác nhận.
 */
async function fakeUpload(user, { asset = {}, version = nextVersion += 7 } = {}) {
  const ticket = await askSignature(user);
  assert.equal(ticket.status, 200, JSON.stringify(ticket.body));
  const publicId = ticket.body.fields.public_id;
  fake.assets.set(publicId, { public_id: publicId, version, format: 'jpg', width: 1024, height: 768, bytes: 48213, resource_type: 'image', type: 'upload', ...asset });
  return { public_id: publicId, version, signature: cloudSigned(publicId, version) };
}
async function userWithUpload(options) {
  const user = await createUser({ dob: ADULT_DOB });
  const upload = await fakeUpload(user, options);
  assert.equal((await confirmUpload(user, upload)).status, 200);
  return Object.assign(user, { upload });
}

// Trang "Verifying signatures in the JSON response" (đọc 12-02) ghi chuỗi đưa vào SHA-1 là
// "public_id=sample&version=1315060510abcd" nhưng in kết quả b4ad47fb…, mà SHA-1 của đúng chuỗi đó là 912d90b6…: con số
// in trong tài liệu sai, chuỗi thì đúng. Chữ ký phản hồi thật của Cloudinary đã khớp hàm này ở tiêu chí "Cloudinary thật".
test('chữ ký phản hồi theo đúng quy tắc ký chung của Cloudinary với public_id và version', () => {
  assert.equal(responseSignature('sample', 1315060510, 'abcd'), signParams({ version: 1315060510, public_id: 'sample' }, 'abcd'));
  assert.equal(responseSignature('sample', 1315060510, 'abcd'), '912d90b6fe28aa6820cf928bc440a65a0f36e002');
});

test('chưa đăng nhập thì không xác nhận được ảnh (401)', async () => {
  const res = await request('/auth/me/avatar', { method: 'PUT', body: { public_id: 'dev/avatars/x', version: 1, signature: 'x' } });
  assert.equal(res.status, 401);
});

test('xác nhận đúng mã đang chờ, chữ ký đúng, Admin API thấy ảnh hợp lệ: lưu ảnh, URL không chứa id, mã chờ chỉ dùng một lần', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const upload = await fakeUpload(user);
  const from = fake.calls.length;
  const res = await confirmUpload(user, upload);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.user.avatarUrl,
    `https://res.cloudinary.com/${CLOUD.name}/image/upload/c_fill,g_face,w_256,h_256,f_auto,q_auto/v${upload.version}/${upload.public_id}`);
  assert.ok(!res.body.user.avatarUrl.includes(user.id), 'URL ảnh không được chứa id người dùng');
  assert.deepEqual(res.body.user.avatar, { kind: 'upload' });
  // Server hỏi Admin API (có xác thực bằng khóa của server) trước khi lưu.
  const [lookup] = lookupsSince(from);
  assert.equal(lookup.url, `https://api.cloudinary.com/v1_1/${CLOUD.name}/resources/image/upload/${upload.public_id}`);
  assert.equal(lookup.auth, 'Basic ' + Buffer.from(`${CLOUD.key}:${CLOUD.secret}`).toString('base64'));
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar.kind, 'upload');
  assert.equal(stored.avatar.publicId, upload.public_id);
  assert.equal(stored.avatar.version, upload.version);
  assert.ok(Date.now() - stored.avatar.updatedAt.getTime() < 60_000);
  assert.equal(stored.avatarPendingId ?? null, null);
  // Gửi lại đúng bộ phản hồi này (chữ ký vẫn đúng) thì không còn mã chờ nào khớp.
  const replay = await confirmUpload(user, upload);
  assert.equal(replay.status, 409);
  assert.equal(replay.body.code, 'AVATAR_STALE');
});

test('đổi ảnh: ảnh mới được lưu rồi ảnh cũ mới bị xóa trên Cloudinary', async () => {
  const user = await userWithUpload();
  const next = await fakeUpload(user);
  const from = fake.calls.length;
  assert.equal((await confirmUpload(user, next)).status, 200);
  assert.deepEqual(destroysSince(from).map(call => call.form.public_id), [user.upload.public_id]);
  assert.equal((await User.findById(user.id).lean()).avatar.publicId, next.public_id);
});

test('public_id khác mã đang chờ thì 403 (kể cả mã của người khác và mã cố định kiểu cũ); không có mã chờ thì 409', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const other = await createUser({ dob: ADULT_DOB });
  const othersUpload = await fakeUpload(other);
  const mine = await fakeUpload(user);
  for (const publicId of [othersUpload.public_id, `dev/avatars/${user.id}`, `avatars/${mine.public_id.split('/').pop()}`, `${mine.public_id} `, `${mine.public_id}/x`]) {
    const res = await confirmUpload(user, { public_id: publicId, version: mine.version, signature: cloudSigned(publicId, mine.version) });
    assert.equal(res.status, 403, publicId);
    assert.equal(res.body.code, 'AVATAR_FORBIDDEN');
  }
  assert.equal((await User.findById(user.id).lean()).avatar ?? null, null);
  const fresh = await createUser({ dob: ADULT_DOB }); // chưa từng xin chữ ký
  const stale = await confirmUpload(fresh, othersUpload);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'AVATAR_STALE');
});

test('chữ ký sai, thiếu hay sai độ dài thì 400 và không lưu gì', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const good = await fakeUpload(user);
  const flipped = good.signature.slice(0, -1) + (good.signature.endsWith('0') ? '1' : '0');
  const forged = [flipped, good.signature.slice(0, 20), good.signature + '00', good.signature.toUpperCase(),
    cloudSigned(good.public_id, good.version, 'secret-khac'), cloudSigned(good.public_id, good.version + 1), '', undefined, ['a']];
  for (const signature of forged) {
    const res = await confirmUpload(user, { ...good, signature });
    assert.equal(res.status, 400, JSON.stringify(signature));
    assert.equal(res.body.code, 'AVATAR_SIGNATURE_INVALID');
  }
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar ?? null, null);
  assert.equal(stored.avatarPendingId, good.public_id, 'chữ ký sai không làm mất mã chờ của lần tải thật');
});

test('version phải là số nguyên dương, không nhận chuỗi hay số lẻ', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const good = await fakeUpload(user);
  for (const version of [String(good.version), 0, -5, 1.5, null, undefined, Number.MAX_SAFE_INTEGER + 2]) {
    const res = await confirmUpload(user, { ...good, version, signature: cloudSigned(good.public_id, version) });
    assert.equal(res.status, 400, String(version));
    assert.equal(res.body.code, 'AVATAR_INVALID');
  }
});

test('Admin API thấy ảnh không đạt (không có, sai định dạng, quá 1024px, sai loại, sai version) thì 400, ảnh bị xóa, mã chờ hết hiệu lực', async () => {
  const cases = [
    ['không có trên Cloudinary', null],
    ['định dạng svg', { format: 'svg' }],
    ['định dạng gif', { format: 'gif' }],
    ['rộng 1600px (bỏ qua biến đổi khi nhận)', { width: 1600 }],
    ['cao 4000px', { height: 4000 }],
    ['loại raw', { resource_type: 'raw' }],
    ['kiểu private', { type: 'private' }],
    ['version khác', { version: 42 }],
  ];
  for (const [name, asset] of cases) {
    const user = await createUser({ dob: ADULT_DOB });
    const upload = await fakeUpload(user, { asset: asset ?? {} });
    if (asset === null) fake.assets.delete(upload.public_id);
    const from = fake.calls.length;
    const res = await confirmUpload(user, upload);
    assert.equal(res.status, 400, name);
    assert.equal(res.body.code, 'AVATAR_INVALID', name);
    const stored = await User.findById(user.id).lean();
    assert.equal(stored.avatar ?? null, null, name);
    assert.equal(stored.avatarPendingId ?? null, null, name);
    if (asset !== null) assert.deepEqual(destroysSince(from).map(call => call.form.public_id), [upload.public_id], name);
  }
});

test('Admin API không trả lời được thì 502, chưa lưu, mã chờ còn để thử lại', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const upload = await fakeUpload(user);
  fake.lookupReply = () => new Response('loi', { status: 500 });
  try {
    const res = await confirmUpload(user, upload);
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'AVATAR_CHECK_FAILED');
  } finally { fake.lookupReply = null; }
  assert.equal((await User.findById(user.id).lean()).avatarPendingId, upload.public_id);
  assert.equal((await confirmUpload(user, upload)).status, 200);
});

test('gửi lại phản hồi cũ sau khi ảnh bị gỡ thì 409; ảnh mới tải sau đó vẫn nhận', async () => {
  const user = await userWithUpload();
  await User.updateOne({ _id: user.id }, { $set: { avatar: null } }); // Super Admin gỡ (task 5 làm qua API)
  const res = await confirmUpload(user, user.upload);
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'AVATAR_STALE');
  assert.equal((await User.findById(user.id).lean()).avatar, null);
  assert.equal((await confirmUpload(user, await fakeUpload(user))).status, 200);
});

// ---------- Task 4: xóa ảnh ----------

const removeAvatar = user => request('/auth/me/avatar', { method: 'DELETE', as: user });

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
  assert.equal(call.form.public_id, user.upload.public_id);
  assert.equal(call.form.invalidate, 'true');
  assert.equal(call.form.api_key, CLOUD.key);
  const expected = crypto.createHash('sha1')
    .update(`invalidate=true&public_id=${user.upload.public_id}&timestamp=${call.form.timestamp}${CLOUD.secret}`).digest('hex');
  assert.equal(call.form.signature, expected);
  assert.ok(!JSON.stringify(call).includes(CLOUD.secret), 'secret không được gửi đi');
  assert.equal((await User.findById(user.id).lean()).avatar, null);
  assert.equal((await confirmUpload(user, user.upload)).status, 409, 'phản hồi cũ không dựng lại được ảnh đã xóa');
});

test('Cloudinary báo ảnh không còn (not found) thì vẫn coi là đã xóa', async () => {
  const user = await userWithUpload();
  let res;
  await withFakeCloudinary({ result: 'not found' }, async () => { res = await removeAvatar(user); });
  assert.equal(res.status, 200);
  assert.equal((await User.findById(user.id).lean()).avatar, null);
});

test('Cloudinary lỗi thì trả 502 rõ ràng, không âm thầm xóa trường trong DB', async () => {
  const replies = [() => new Response('loi', { status: 500 }), { error: { message: 'Invalid Signature' } }, { result: 'error' }, () => { throw new TypeError('fetch failed'); }];
  for (const reply of replies) {
    const user = await userWithUpload();
    let res;
    await withFakeCloudinary(reply, async () => { res = await removeAvatar(user); });
    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'AVATAR_DELETE_FAILED');
    assert.equal((await User.findById(user.id).lean()).avatar.kind, 'upload');
  }
});

// Trình duyệt tải ảnh lên trước bước xác nhận, nên nếu xác nhận hỏng (mạng đứt, đóng tab) thì ảnh nằm trên Cloudinary
// dưới mã đang chờ mà DB chưa biết. Xóa hay chọn hình có sẵn đều dọn mã chờ đó; lần dọn này không bắt buộc thành công.
test('ảnh đã tải mà chưa xác nhận: xóa hay chọn hình có sẵn dọn ảnh của mã đang chờ, lỗi Cloudinary không chặn', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const halfDone = await fakeUpload(user); // đã lên Cloudinary, bước xác nhận chưa từng chạy
  let res;
  const calls = await withFakeCloudinary({ result: 'ok' }, async () => { res = await removeAvatar(user); });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.map(call => call.form.public_id), [halfDone.public_id]);
  assert.equal((await User.findById(user.id).lean()).avatarPendingId ?? null, null);
  assert.equal((await confirmUpload(user, halfDone)).status, 409, 'mã chờ đã bị hủy');

  const second = await fakeUpload(user);
  const presetCalls = await withFakeCloudinary(() => new Response('loi', { status: 500 }), async () => {
    res = await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId: AVATAR_PRESETS[0].id }, as: user });
  });
  assert.deepEqual(presetCalls.map(call => call.form.public_id), [second.public_id]);
  assert.equal(res.status, 200, 'lần dọn lỗi không được chặn việc chọn hình có sẵn');
});

test('không có ảnh tự tải và không có mã chờ: xóa hay chọn hình có sẵn không gọi Cloudinary, kể cả khi chưa cấu hình', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const from = fake.calls.length;
  const saved = process.env.CLOUDINARY_API_SECRET;
  delete process.env.CLOUDINARY_API_SECRET;
  try {
    assert.equal((await request('/auth/me/avatar/preset', { method: 'PUT', body: { presetId: AVATAR_PRESETS[3].id }, as: user })).status, 200);
    assert.equal((await removeAvatar(user)).status, 200);
  } finally { process.env.CLOUDINARY_API_SECRET = saved; }
  assert.equal(fake.calls.length, from);
  assert.equal((await User.findById(user.id).lean()).avatar, null);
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
  assert.deepEqual(calls.map(call => call.form.public_id), [user.upload.public_id]);
  assert.equal(ok.body.user.avatarUrl, `/avatars/${presetId}.svg`);
});

test('lệnh xóa chạy đua với một lần xác nhận ảnh mới: trả 409, không ghi đè ảnh vừa lưu thành null', async () => {
  const user = await userWithUpload();
  const racing = { kind: 'upload', publicId: 'dev/avatars/' + 'a'.repeat(32), version: 1733999999, updatedAt: new Date() };
  let res;
  // Trong lúc server đang xóa ảnh cũ trên Cloudinary, một lần xác nhận khác vừa lưu ảnh mới.
  await withFakeCloudinary(async () => { await User.updateOne({ _id: user.id }, { $set: { avatar: racing } }); return { result: 'ok' }; },
    async () => { res = await removeAvatar(user); });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'AVATAR_CHANGED');
  assert.equal((await User.findById(user.id).lean()).avatar.publicId, racing.publicId);
});

test('xin chữ ký chạy đua với một lần xác nhận: không xóa ảnh vừa trở thành ảnh đại diện', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const upload = await fakeUpload(user);
  // Giữ lần xin chữ ký thứ hai lại ngay sau khi nó đọc tài khoản (lúc mã chờ vẫn là ảnh vừa tải), để lần xác nhận chen vào.
  const RunnerProfile = require('../../src/backend/models/RunnerProfile');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const realFindOne = RunnerProfile.findOne;
  let entered;
  const reached = new Promise(resolve => { entered = resolve; });
  RunnerProfile.findOne = function (...args) {
    const query = realFindOne.apply(this, args);
    const run = query.then.bind(query);
    query.then = (ok, fail) => { entered(); return gate.then(() => run(ok, fail)); };
    return query;
  };
  let second;
  try {
    second = askSignature(user);
    await reached;
  } finally { RunnerProfile.findOne = realFindOne; }
  assert.equal((await confirmUpload(user, upload)).status, 200);
  release();
  assert.equal((await second).status, 200);
  assert.equal((await User.findById(user.id).lean()).avatar.publicId, upload.public_id);
  assert.ok(fake.assets.has(upload.public_id), 'ảnh đang là ảnh đại diện không được bị xóa trên Cloudinary');
});

test('hai lần xin chữ ký cùng lúc: mã bị thay thế luôn được dọn, không thành ảnh mồ côi', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const from = fake.calls.length;
  const tickets = await Promise.all([askSignature(user), askSignature(user)]);
  const pending = (await User.findById(user.id).lean()).avatarPendingId;
  const ids = tickets.map(ticket => ticket.body.fields.public_id);
  assert.ok(ids.includes(pending));
  const replaced = ids.find(id => id !== pending);
  assert.deepEqual(destroysSince(from).map(call => call.form.public_id), [replaced]);
});

test('lệnh xóa chạy đua với một lần xác nhận: ảnh vừa lưu không bị xóa trên Cloudinary', async () => {
  const user = await userWithUpload();
  const upload = await fakeUpload(user);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let entered;
  const reached = new Promise(resolve => { entered = resolve; });
  let res;
  let held = false;
  await withFakeCloudinary(async form => {
    // Chỉ giữ lần xóa đầu (của lệnh DELETE); lần xác nhận cũng xóa ảnh cũ sau khi lưu, lần đó phải chạy luôn.
    if (form.public_id === user.upload.public_id && !held) { held = true; entered(); await gate; }
    return { result: 'ok' };
  }, async () => {
    const removing = removeAvatar(user); // đang chờ Cloudinary xóa ảnh cũ
    await reached;
    assert.equal((await confirmUpload(user, upload)).status, 200);
    release();
    res = await removing;
  });
  assert.equal(res.status, 409);
  assert.equal((await User.findById(user.id).lean()).avatar.publicId, upload.public_id);
  assert.ok(fake.assets.has(upload.public_id), 'ảnh vừa lưu không được bị xóa');
});

test('đổi ảnh mà Cloudinary lỗi khi xóa ảnh cũ: ảnh cũ được ghi lại và xóa ở lần thao tác ảnh sau', async () => {
  const user = await userWithUpload();
  const old = user.upload.public_id;
  const next = await fakeUpload(user);
  let res;
  await withFakeCloudinary(() => new Response('loi', { status: 500 }), async () => { res = await confirmUpload(user, next); });
  assert.equal(res.status, 200, 'ảnh mới vẫn được lưu');
  assert.ok(fake.assets.has(old));
  assert.deepEqual((await User.findById(user.id).lean()).avatarTrash, [old]);
  const from = fake.calls.length;
  assert.equal((await askSignature(user)).status, 200);
  assert.ok(destroysSince(from).some(call => call.form.public_id === old), 'lần sau xóa lại ảnh cũ');
  assert.ok(!fake.assets.has(old));
  assert.deepEqual((await User.findById(user.id).lean()).avatarTrash ?? [], []);
  assert.ok(!JSON.stringify((await request('/auth/me', { as: user })).body).includes(old), '/auth/me không lộ danh sách chờ xóa');
});

test('máy không phải production không xóa ảnh nằm ngoài thư mục dev/avatars/ (ví dụ DB khôi phục từ bản sao production)', async () => {
  const user = await createUser({ dob: ADULT_DOB });
  const productionId = 'avatars/' + crypto.randomBytes(16).toString('hex');
  fake.assets.set(productionId, { public_id: productionId });
  await User.updateOne({ _id: user.id }, { $set: { avatar: { kind: 'upload', publicId: productionId, version: 1733600000, updatedAt: new Date() } } });
  const from = fake.calls.length;
  const res = await removeAvatar(user);
  assert.equal(res.status, 200);
  assert.deepEqual(destroysSince(from), []);
  assert.ok(fake.assets.has(productionId));
  assert.equal((await User.findById(user.id).lean()).avatar, null);
});

test('bỏ ảnh tải dở: chỉ dọn ảnh của mã đang chờ, ảnh đại diện đang dùng giữ nguyên', async () => {
  const dropPending = user => request('/auth/me/avatar/pending', { method: 'DELETE', as: user });
  assert.equal((await dropPending(null)).status, 401);
  const user = await userWithUpload();
  const halfDone = await fakeUpload(user);
  const from = fake.calls.length;
  const res = await dropPending(user);
  assert.equal(res.status, 200);
  assert.deepEqual(destroysSince(from).map(call => call.form.public_id), [halfDone.public_id]);
  const stored = await User.findById(user.id).lean();
  assert.equal(stored.avatar.publicId, user.upload.public_id, 'ảnh đang dùng không bị xóa');
  assert.equal(stored.avatarPendingId ?? null, null);
  assert.ok(fake.assets.has(user.upload.public_id));
  assert.equal(res.body.user.avatarUrl, avatarDeliveryUrl(user.upload.public_id, user.upload.version));
  assert.equal((await confirmUpload(user, halfDone)).status, 409, 'mã chờ đã hết hiệu lực');
  // Không có gì đang chờ: vẫn 200, không gọi Cloudinary.
  const again = fake.calls.length;
  assert.equal((await dropPending(user)).status, 200);
  assert.deepEqual(destroysSince(again), []);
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
  const target = await userWithUpload();
  const before = await findInAdminList(admin, target);
  assert.equal(before.avatarUrl, avatarDeliveryUrl(target.upload.public_id, target.upload.version));
  assert.equal(before.avatarKind, 'upload');
  let res;
  const calls = await withFakeCloudinary({ result: 'ok' }, async () => { res = await adminRemove(admin, target); });
  assert.equal(res.status, 200);
  assert.deepEqual(calls.map(call => [call.form.public_id, call.form.invalidate]), [[target.upload.public_id, 'true']]);
  assert.equal(res.body.user.avatarUrl, null);
  assert.ok(res.body.user.avatarRemovedAt);
  const stored = await User.findById(target.id).lean();
  assert.equal(stored.avatar, null);
  assert.equal(String(stored.avatarRemovedBy), admin.id);
  assert.ok(stored.avatarRemovedAt instanceof Date);
  assert.equal((await confirmUpload(target, target.upload)).status, 409);
});

test('không gỡ được ảnh của chính mình hay của Super Admin khác qua trang quản trị', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  const otherAdmin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  for (const target of [admin, otherAdmin]) {
    await User.updateOne({ _id: target.id }, { $set: { avatar: { kind: 'upload', publicId: 'dev/avatars/' + crypto.randomBytes(16).toString('hex'), version: 5, updatedAt: new Date() } } });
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
  // Phản hồi cho người khác không bao giờ chứa _id của chủ ảnh (URL ảnh dùng mã ngẫu nhiên, không dùng id).
  assert.ok(!JSON.stringify(body).includes(person.id), `${where}: phản hồi lộ id của ${person.fullName}`);
}

test('hồ sơ cộng đồng, bài đăng, báo cáo và chat đều trả avatarUrl của người có ảnh; bình luận thì không', async () => {
  const admin = await createUser({ role: 'SUPER_ADMIN', dob: ADULT_DOB });
  const a = await member({ fullName: 'Ảnh Đại Diện' });
  const b = await member({ fullName: 'Bạn Đồng Hành' });
  const aPublicId = 'dev/avatars/' + crypto.randomBytes(16).toString('hex');
  await User.updateOne({ _id: a.id }, { $set: { avatar: { kind: 'upload', publicId: aPublicId, version: 1733400000, updatedAt: new Date() } } });
  const url = avatarDeliveryUrl(aPublicId, 1733400000);

  assertAvatarEverywhere((await request('/community/profiles', { as: b })).body, a, url, 'danh sách hồ sơ');
  assertAvatarEverywhere((await request(`/community/profiles/${a.handle}`, { as: b })).body, a, url, 'trang hồ sơ');

  const postA = await request('/posts', { method: 'POST', as: a, body: { text: 'Sáng nay chạy 10K' } });
  assert.equal(postA.status, 201);
  const postId = postA.body.post.id;
  assertAvatarEverywhere(postA.body, a, url, 'bài vừa đăng');
  assertAvatarEverywhere((await request('/posts', { as: b })).body, a, url, 'bảng tin');
  const commentA = await request(`/posts/${postId}/comments`, { method: 'POST', as: a, body: { text: 'Cảm ơn mọi người' } });
  assert.equal(commentA.status, 201);
  const comments = (await request(`/posts/${postId}/comments`, { as: b })).body;
  assert.ok(peopleNamed(comments, a.fullName).length > 0);
  assert.ok(!JSON.stringify(comments).includes('avatarUrl'), 'bình luận không trả ảnh đại diện (profile-v2 không hứa hiện ảnh ở bình luận)');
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
  assertAvatarEverywhere((await request('/chat/blocks', { as: b })).body, a, null, 'danh sách đã chặn');

  // Người chưa có ảnh: avatarUrl là null chứ không thiếu khóa, để giao diện quay về chữ viết tắt. Xem bằng người thứ ba,
  // vì b vừa chặn a nên a không còn thấy b trong danh sách.
  const plain = peopleNamed((await request('/community/profiles', { as: await member() })).body, b.fullName);
  assert.ok(plain.length > 0);
  for (const item of plain) assert.equal(item.avatarUrl, null);
});

test('chặn ở chiều nào, hay chủ ảnh bị khóa tài khoản: người kia trong chat không thấy ảnh, kể cả ảnh tải sau khi chặn', async () => {
  const owner = await member({ fullName: 'Chủ Ảnh Chặn' });
  const blocked = await member({ fullName: 'Người Bị Chặn' });
  const partner = await member({ fullName: 'Bạn Chat Khác' });
  const chatWith = async (from, to) => {
    const invited = await request('/chat/invites', { method: 'POST', as: from, body: { handle: to.handle, text: 'chào', clientMessageId: crypto.randomUUID() } });
    assert.equal(invited.status, 201);
    assert.equal((await request(`/chat/conversations/${invited.body.conversation.id}/accept`, { method: 'POST', as: to })).status, 200);
    return invited.body.conversation.id;
  };
  const blockedChat = await chatWith(blocked, owner);
  const partnerChat = await chatWith(partner, owner);
  assert.equal((await request(`/chat/conversations/${blockedChat}/block`, { method: 'POST', as: owner })).status, 204);
  // Ảnh tải sau khi chặn.
  const ownerPhoto = 'dev/avatars/' + crypto.randomBytes(16).toString('hex');
  await User.updateOne({ _id: owner.id }, { $set: { avatar: { kind: 'upload', publicId: ownerPhoto, version: 1733700000, updatedAt: new Date() } } });
  const url = avatarDeliveryUrl(ownerPhoto, 1733700000);
  assertAvatarEverywhere((await request('/chat/conversations', { as: blocked })).body, owner, null, 'danh sách chat của người bị chặn');
  assertAvatarEverywhere((await request(`/chat/conversations/${blockedChat}`, { as: blocked })).body, owner, null, 'cuộc chat của người bị chặn');
  assertAvatarEverywhere((await request(`/chat/conversations/${partnerChat}`, { as: partner })).body, owner, url, 'người không bị chặn vẫn thấy ảnh');
  await User.updateOne({ _id: owner.id }, { $set: { status: 'BANNED' } });
  assertAvatarEverywhere((await request('/chat/conversations', { as: partner })).body, owner, null, 'chủ ảnh bị khóa tài khoản');
});

test('văn bản đồng ý hồ sơ mới (profile-v2) nêu ảnh đại diện; profile-v1 giữ nguyên trong lịch sử', () => {
  assert.equal(PROFILE_CONSENT.version, 'profile-v2');
  assert.match(PROFILE_CONSENT.text, /ảnh đại diện/);
  const v1 = CONSENT_HISTORY.find(c => c.version === 'profile-v1');
  assert.ok(v1, 'profile-v1 vẫn còn trong lịch sử');
  assert.match(v1.text, /màu avatar/);
  assert.deepEqual(CONSENT_HISTORY.map(c => c.version), ['profile-v1', 'chat-v1', 'profile-v2', 'chat-v2']);
});

test('người không có hồ sơ cộng đồng: người khác trong chat không thấy ảnh đại diện của họ (đúng lời hứa ở profile-v2)', async () => {
  const noProfile = await member({ profile: false, fullName: 'Chưa Bật Hồ Sơ' });
  const friend = await member({ fullName: 'Bạn Có Hồ Sơ' });
  const noProfileId = 'dev/avatars/' + crypto.randomBytes(16).toString('hex');
  await User.updateOne({ _id: noProfile.id }, { $set: { avatar: { kind: 'upload', publicId: noProfileId, version: 1733500000, updatedAt: new Date() } } });
  const invited = await request('/chat/invites', { method: 'POST', as: noProfile, body: { handle: friend.handle, text: 'chào', clientMessageId: crypto.randomUUID() } });
  assert.equal(invited.status, 201);
  const seen = peopleNamed((await request('/chat/conversations?box=invites', { as: friend })).body, 'Chưa Bật Hồ Sơ');
  assert.ok(seen.length > 0);
  for (const item of seen) assert.equal(item.avatarUrl, null);
  // Bật hồ sơ rồi thì ảnh mới hiện.
  await createProfileWithHandle({ userId: noProfile.id, consentAt: new Date(), consentVersion: 'profile-v2' }, 'Chưa Bật Hồ Sơ');
  const after = peopleNamed((await request('/chat/conversations?box=invites', { as: friend })).body, 'Chưa Bật Hồ Sơ');
  for (const item of after) assert.equal(item.avatarUrl, avatarDeliveryUrl(noProfileId, 1733500000));
});
