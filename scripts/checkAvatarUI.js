// Kiểm giao diện ảnh đại diện (P29) từ đầu đến cuối: chọn ảnh ở /account (sai định dạng, quá lớn, mạng lỗi, tải thành
// công), thấy ảnh ở header, trang cộng đồng, bảng tin và danh sách chat của người khác; xóa ảnh có bước xác nhận; chọn
// hình có sẵn; người dưới 16 tuổi phải tick "Bố mẹ đã biết"; Super Admin gỡ ảnh; ảnh lỗi thì quay về chữ viết tắt.
//
// Cần chạy trước: npm run dev:web (cổng 3000, hoặc đặt WEB_TEST_URL). KHÔNG chạy dev:api: script tự bật API ở cổng
// PORT (mặc định 5000) ngay trong tiến trình này, với tài khoản Cloudinary giả, để cả trình duyệt lẫn backend đều không
// gọi Cloudinary thật:
//   - request của trình duyệt tới api.cloudinary.com và res.cloudinary.com bị chặn bằng page.route;
//   - request destroy của backend bị chặn bằng fetch giả trong tiến trình này.
// Secret giả được đặt trước khi nạp server, nên secret thật trong .env không được dùng và không bao giờ được in ra.
// Rào chắn: chỉ chạy khi MONGODB_URI trỏ vào 127.0.0.1 hoặc localhost (DB dev), không bao giờ ghi vào Atlas. Tài khoản
// thử có hậu tố ngẫu nhiên và được xóa khi xong.
// Chạy: node scripts/checkAvatarUI.js   (SCREENSHOT_DIR=<thư mục> để lưu ảnh chụp màn hình)
require('dotenv').config({ quiet: true });

process.env.CLOUDINARY_CLOUD_NAME = 'runfurther-ui-gia';
process.env.CLOUDINARY_API_KEY = '000000000000';
process.env.CLOUDINARY_API_SECRET = 'secret-gia-chi-dung-cho-script-ui';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const uri = process.env.MONGODB_URI || '';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) {
  console.error('Dừng: MONGODB_URI phải trỏ vào MongoDB ở máy (127.0.0.1 hoặc localhost). Script không chạy trên Atlas.');
  process.exit(1);
}

// Backend gọi destroy qua fetch: chặn tại đây, ghi lại để kiểm, không có request nào ra Cloudinary thật.
const nativeFetch = global.fetch;
const destroyCalls = [];
// Ảnh trình duyệt đã "tải lên" Cloudinary giả (route trong fakeCloudinary): public_id → các trường Admin API trả về, để
// bước xác nhận của backend kiểm được ảnh thật như với Cloudinary thật.
const cloudAssets = new Map();
global.fetch = async (input, options = {}) => {
  const url = String(input);
  if (url.startsWith('https://api.cloudinary.com/')) {
    const lookup = /\/resources\/image\/upload\/(.+)$/.exec(url);
    if (lookup && (options.method ?? 'GET') === 'GET') {
      const asset = cloudAssets.get(decodeURIComponent(lookup[1]));
      return asset ? Response.json(asset) : Response.json({ error: { message: 'Resource not found' } }, { status: 404 });
    }
    const form = Object.fromEntries(new URLSearchParams(String(options.body)));
    destroyCalls.push({ url, form });
    cloudAssets.delete(form.public_id);
    return Response.json({ result: 'ok' });
  }
  return nativeFetch(input, options);
};

const { chromium, expect: baseExpect } = require('@playwright/test');
const mongoose = require('mongoose');
const { startServer } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const Wallet = require('../src/backend/models/Wallet');
const RunnerProfile = require('../src/backend/models/RunnerProfile');
const ChatMember = require('../src/backend/models/ChatMember');
const CommunityProfile = require('../src/backend/models/CommunityProfile');
const Post = require('../src/backend/models/Post');
const PostComment = require('../src/backend/models/PostComment');
const PostDailyCount = require('../src/backend/models/PostDailyCount');
const Conversation = require('../src/backend/models/Conversation');
const Message = require('../src/backend/models/Message');
const { createProfileWithHandle } = require('../src/backend/services/communityHandle');
const { signAccessToken } = require('../src/backend/services/authToken');

const base = process.env.WEB_TEST_URL || 'http://localhost:3000';
const apiBase = `http://localhost:${process.env.PORT || 5000}/api`;
const expect = baseExpect.configure({ timeout: 20000 });
const ALERT = '#main-content .avatar-error';
const STATUS = '#main-content .avatar-status';
const stamp = crypto.randomBytes(4).toString('hex');
const shots = process.env.SCREENSHOT_DIR || '';
const SAMPLE = path.join(__dirname, 'demo-assets', 'demo-bo-ho-xuan-2027.webp');
const SECRET = process.env.CLOUDINARY_API_SECRET;
const created = [];
// Lỗi JavaScript trên trang: gom lại rồi kiểm ở cuối, không ném trong lúc Playwright đang phát sự kiện.
const pageErrors = [];

function yearsAgo(years) {
  const day = new Date();
  day.setUTCFullYear(day.getUTCFullYear() - years);
  return day.toISOString().slice(0, 10);
}

async function createAccount({ fullName, role = 'RUNNER', dob = yearsAgo(30), community = true }) {
  const user = await User.create({ email: `p29-${created.length}-${stamp}@test.local`, fullName, phone: '0900000029', passwordHash: 'khong-dung', systemRole: role });
  created.push(user._id);
  await Wallet.create({ userId: user._id, balance: 0, currency: 'VND' });
  await RunnerProfile.create({ userId: user._id, dob: dob ? new Date(dob) : null });
  let handle = null;
  if (community) {
    await ChatMember.create({ userId: user._id, consentAt: new Date(), consentVersion: 'chat-v1' });
    handle = (await createProfileWithHandle({ userId: user._id, consentAt: new Date(), consentVersion: 'profile-v2' }, fullName)).handle;
  }
  return { id: String(user._id), email: user.email, fullName, handle, token: signAccessToken(user), role };
}

async function callApi(apiPath, { method = 'GET', as, body } = {}) {
  const response = await nativeFetch(apiBase + apiPath, {
    method,
    headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: 'Bearer ' + as.token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

// Đọc các trường của request multipart gửi lên Cloudinary; trả cả phần file (Buffer) và kiểu nội dung của nó.
function readMultipart(request) {
  const type = request.headers()['content-type'] || '';
  const boundary = type.split('boundary=')[1];
  const raw = request.postDataBuffer();
  const fields = {};
  let file = null;
  for (const part of raw.toString('latin1').split('--' + boundary)) {
    const name = /name="([^"]+)"/.exec(part)?.[1];
    if (!name) continue;
    const start = part.indexOf('\r\n\r\n') + 4;
    const body = part.slice(start, part.lastIndexOf('\r\n'));
    if (name === 'file') file = { contentType: /Content-Type: ([^\r\n]+)/i.exec(part)?.[1], bytes: Buffer.from(body, 'latin1') };
    else fields[name] = Buffer.from(body, 'latin1').toString('utf8');
  }
  return { fields, file };
}

// Kích thước và có EXIF hay không của một JPEG, đọc thẳng các marker (không cần thư viện ảnh).
function inspectJpeg(bytes) {
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'file gửi lên phải là JPEG');
  let offset = 2, exif = false, width = 0, height = 0;
  while (offset < bytes.length) {
    const marker = bytes.readUInt16BE(offset);
    const length = bytes.readUInt16BE(offset + 2);
    if (marker === 0xffe1 && bytes.slice(offset + 4, offset + 8).toString('latin1') === 'Exif') exif = true;
    if (marker >= 0xffc0 && marker <= 0xffc2) { height = bytes.readUInt16BE(offset + 5); width = bytes.readUInt16BE(offset + 7); break; }
    offset += 2 + length;
  }
  return { width, height, exif };
}

/** Chặn Cloudinary cho một trang: tải lên trả phản hồi có chữ ký đúng (secret giả), ảnh hiển thị trả ảnh mẫu. */
async function fakeCloudinary(page, uploads, { failUpload = false, imageStatus = 200 } = {}) {
  await page.route('https://api.cloudinary.com/**', async route => {
    if (failUpload) return route.abort('internetdisconnected');
    const { fields, file } = readMultipart(route.request());
    uploads.push({ fields, file });
    await new Promise(resolve => setTimeout(resolve, 400)); // đủ lâu để thấy thanh tiến độ
    const version = Math.floor(Date.now() / 1000) + uploads.length;
    const { width, height } = inspectJpeg(file.bytes);
    cloudAssets.set(fields.public_id, { public_id: fields.public_id, version, format: 'jpg', width, height, bytes: file.bytes.length, resource_type: 'image', type: 'upload' });
    const signature = crypto.createHash('sha1').update(`public_id=${fields.public_id}&version=${version}${SECRET}`).digest('hex');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ public_id: fields.public_id, version, signature }) });
  });
  await page.route('https://res.cloudinary.com/**', route => (imageStatus === 200
    ? route.fulfill({ status: 200, contentType: 'image/webp', body: fs.readFileSync(SAMPLE) })
    : route.fulfill({ status: imageStatus, body: '' })));
}

// Mỗi lần mở là một browser context riêng: các trang cùng context dùng chung localStorage, và /account tự tải lại khi
// rf_token đổi, nên mở người khác trong cùng context sẽ biến trang đang kiểm thành tài khoản của người kia.
async function openAs(browser, user, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'vi-VN', ...options });
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(base + '/lookup', { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ token, user }) => {
    localStorage.setItem('rf_token', token);
    localStorage.setItem('rf_user', JSON.stringify(user));
  }, { token: user.token, user: { id: user.id, fullName: user.fullName, email: user.email, systemRole: user.role } });
  return page;
}

async function openAvatarEditor(page) {
  await page.goto(base + '/account', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Chỉnh sửa hồ sơ' }).click();
  await expect(page.getByRole('heading', { name: 'Ảnh đại diện', exact: true })).toBeVisible();
}

const fileInput = page => page.locator('input[type="file"][aria-label="Chọn ảnh đại diện"]');
const headerImage = page => page.locator('.account-trigger .runner-avatar img');
// Ảnh phải thật sự hiện ra (đã tải xong, có kích thước), không chỉ có thuộc tính src.
async function expectPhoto(image, src) {
  await image.scrollIntoViewIfNeeded();
  await expect(image).toHaveAttribute('src', src);
  await expect.poll(() => image.evaluate(node => node.complete && node.naturalWidth)).toBeGreaterThan(0);
}
const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, `p29-${name}.png`), fullPage: false }); };

async function cleanup() {
  const conversations = await Conversation.find({ participants: { $in: created } }).select('_id').lean();
  await Promise.all([
    Message.deleteMany({ conversationId: { $in: conversations.map(c => c._id) } }),
    Conversation.deleteMany({ _id: { $in: conversations.map(c => c._id) } }),
    Post.deleteMany({ authorId: { $in: created } }),
    PostComment.deleteMany({ authorId: { $in: created } }),
    PostDailyCount.deleteMany({ userId: { $in: created } }),
    ChatMember.deleteMany({ userId: { $in: created } }),
    CommunityProfile.deleteMany({ userId: { $in: created } }),
    RunnerProfile.deleteMany({ userId: { $in: created } }),
    Wallet.deleteMany({ userId: { $in: created } }),
    User.deleteMany({ _id: { $in: created } }),
  ]);
}

(async () => {
  const server = await startServer();
  const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }), headless: true });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'p29-'));
  try {
    const ana = await createAccount({ fullName: 'Lê Ánh Dương' });
    const bao = await createAccount({ fullName: 'Trần Bảo Ngọc' });
    const kid = await createAccount({ fullName: 'Nguyễn Khôi Nguyên', dob: yearsAgo(12), community: false });
    const noBirthday = await createAccount({ fullName: 'Phạm Chưa Khai', dob: null, community: false });
    const admin = await createAccount({ fullName: 'Quản Trị Viên', role: 'SUPER_ADMIN', community: false });
    assert.equal((await callApi('/posts', { method: 'POST', as: ana, body: { text: 'Sáng nay chạy 10K quanh hồ' } })).status, 201);
    assert.equal((await callApi('/chat/invites', { method: 'POST', as: bao, body: { handle: ana.handle, text: 'Chào bạn', clientMessageId: crypto.randomUUID() } })).status, 201);
    const svgFile = path.join(scratch, 'hinh.svg');
    fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const bigFile = path.join(scratch, 'anh-qua-lon.jpg');
    fs.writeFileSync(bigFile, Buffer.alloc(21 * 1024 * 1024, 1));

    const uploads = [];

    // 1. Ánh Dương mở khung ảnh đại diện: chưa có ảnh, avatar đứng một mình được đọc tên, có 12 hình có sẵn.
    const page = await openAs(browser, ana);
    await fakeCloudinary(page, uploads);
    await openAvatarEditor(page);
    await expect(page.locator('.avatar-stage .runner-avatar')).toHaveAttribute('aria-label', 'Ảnh đại diện của Lê Ánh Dương');
    await expect(page.locator('.avatar-preset')).toHaveCount(12);
    await expect(page.getByRole('button', { name: 'Xóa ảnh' })).toHaveCount(0);
    await expect(page.locator('.account-trigger .runner-avatar')).toHaveAttribute('aria-hidden', 'true');
    // Avatar trên header bị ẩn khỏi trình đọc màn hình, nên ở bề rộng CSS giấu chữ họ tên (801–900px, điện thoại) nút tài
    // khoản vẫn phải có tên đọc được.
    for (const width of [850, 400, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByRole('button', { name: 'Lê Ánh Dương', exact: true })).toBeVisible();
    }
    await shot(page, '1-chua-co-anh');

    // 2. Sai định dạng và ảnh quá lớn: báo lỗi tiếng Việt qua vùng role="alert", không gửi gì lên Cloudinary.
    await fileInput(page).setInputFiles(svgFile);
    await expect(page.locator(ALERT)).toHaveText('Chỉ nhận ảnh JPG, PNG hoặc WebP.');
    // Chọn lại đúng file sai lần nữa: vùng đọc tự động phải đổi DOM để trình đọc màn hình đọc lại câu báo.
    await page.locator(ALERT).evaluate(node => { window.__alertChanges = 0; new MutationObserver(list => { window.__alertChanges += list.length; }).observe(node, { childList: true, subtree: true, characterData: true }); });
    await fileInput(page).setInputFiles(svgFile);
    await expect.poll(() => page.evaluate(() => window.__alertChanges)).toBeGreaterThan(0);
    await expect(page.locator(ALERT)).toHaveText('Chỉ nhận ảnh JPG, PNG hoặc WebP.');
    await fileInput(page).setInputFiles(bigFile);
    await expect(page.locator(ALERT)).toHaveText('Ảnh nặng hơn 20 MB. Hãy chọn ảnh nhẹ hơn.');
    assert.equal(uploads.length, 0);

    // 3. Mạng lỗi khi tải lên: báo rõ, ảnh xem trước vẫn còn để bấm lại.
    const offline = await openAs(browser, ana);
    await fakeCloudinary(offline, [], { failUpload: true });
    await openAvatarEditor(offline);
    await fileInput(offline).setInputFiles(SAMPLE);
    await expect(offline.locator('.avatar-crop-note')).toContainText('cắt vuông quanh khuôn mặt');
    // Mất mạng khi gọi API của RunFurther: câu báo tiếng Việt, không hiện nguyên văn "Failed to fetch" của trình duyệt.
    await offline.route(apiBase + '/auth/me/avatar/signature', route => route.abort('internetdisconnected'));
    await offline.getByRole('button', { name: 'Tải ảnh lên' }).click();
    await expect(offline.locator(ALERT)).toHaveText('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
    await offline.unroute(apiBase + '/auth/me/avatar/signature');
    await offline.getByRole('button', { name: 'Tải ảnh lên' }).click();
    await expect(offline.locator(ALERT)).toContainText('Mạng bị gián đoạn');
    await expect(offline.getByRole('button', { name: 'Tải ảnh lên' })).toBeEnabled();
    await offline.context().close();

    // 4. Tải ảnh thành công: có thanh tiến độ, file gửi đi là JPEG ≤ 1024px, dưới 2 MB, không còn EXIF.
    await fileInput(page).setInputFiles(SAMPLE);
    await expect(page.locator('.avatar-stage.is-preview')).toBeVisible();
    await shot(page, '2-xem-truoc');
    await page.getByRole('button', { name: 'Tải ảnh lên' }).click();
    await expect(page.getByRole('progressbar', { name: 'Tiến độ tải ảnh đại diện' })).toBeVisible();
    await shot(page, '3-dang-tai');
    await expect(page.locator(STATUS)).toHaveText('Đã cập nhật ảnh đại diện.');
    assert.equal(uploads.length, 1);
    const [first] = uploads;
    assert.match(first.fields.public_id, /^dev\/avatars\/[0-9a-f]{32}$/);
    assert.ok(!first.fields.public_id.includes(ana.id), 'mã ảnh không được chứa id người dùng');
    assert.equal(first.fields.overwrite, 'false');
    assert.equal(first.fields.allowed_formats, 'jpg,png,webp');
    assert.equal(first.file.contentType, 'image/jpeg');
    assert.ok(first.file.bytes.length < 2 * 1024 * 1024, `ảnh gửi đi ${first.file.bytes.length} byte`);
    const jpeg = inspectJpeg(first.file.bytes);
    assert.ok(Math.max(jpeg.width, jpeg.height) <= 1024 && jpeg.width > 0, `kích thước ${jpeg.width}x${jpeg.height}`);
    assert.equal(jpeg.exif, false, 'ảnh gửi đi không được còn EXIF');
    const photoUrl = new RegExp(`^https://res\\.cloudinary\\.com/runfurther-ui-gia/image/upload/c_fill,g_face,w_256,h_256,f_auto,q_auto/v\\d+/dev/avatars/[0-9a-f]{32}$`);
    await expectPhoto(headerImage(page), photoUrl);
    await expect(page.getByRole('button', { name: 'Đổi ảnh' })).toBeVisible();
    await shot(page, '4-da-co-anh');

    // 5. Người khác thấy ảnh ở trang cộng đồng, bảng tin, trang hồ sơ và danh sách chat.
    const viewer = await openAs(browser, bao);
    await fakeCloudinary(viewer, []);
    await viewer.goto(base + '/community', { waitUntil: 'domcontentloaded' });
    await expectPhoto(viewer.locator('.post-card', { hasText: 'Sáng nay chạy 10K quanh hồ' }).locator('.runner-avatar img'), photoUrl);
    await shot(viewer, '5-bang-tin');
    await viewer.getByRole('tab', { name: 'Người chạy' }).click();
    await expectPhoto(viewer.locator('.community-card', { hasText: 'Lê Ánh Dương' }).locator('.runner-avatar img'), photoUrl);
    await shot(viewer, '5-nguoi-chay');
    await viewer.goto(base + '/community/' + ana.handle, { waitUntil: 'domcontentloaded' });
    await expectPhoto(viewer.locator('.runner-avatar.avatar-large img'), photoUrl);
    await viewer.goto(base + '/messages', { waitUntil: 'domcontentloaded' });
    await expectPhoto(viewer.locator('.chat-row', { hasText: 'Lê Ánh Dương' }).locator('.runner-avatar img'), photoUrl);
    await shot(viewer, '6-chat');

    // 6. Ảnh lỗi (CDN trả 404) thì quay về chữ viết tắt, không để khung ảnh vỡ.
    const broken = await openAs(browser, bao);
    await fakeCloudinary(broken, [], { imageStatus: 404 });
    await broken.goto(base + '/community', { waitUntil: 'domcontentloaded' });
    await broken.getByRole('tab', { name: 'Người chạy' }).click();
    await expect(broken.locator('.community-card', { hasText: 'Lê Ánh Dương' }).locator('.avatar-monogram')).toHaveText('ÁD');
    await broken.context().close();

    // 7. Xóa ảnh có bước xác nhận; backend gọi destroy có invalidate=true; header quay về chữ viết tắt.
    await page.getByRole('button', { name: 'Xóa ảnh' }).click();
    await expect(page.getByText('Xóa hẳn ảnh này khỏi máy chủ ảnh?')).toBeVisible();
    await expect(page.locator('.avatar-confirm .button-danger')).toBeFocused();
    const storedPhoto = (await User.findById(ana.id).lean()).avatar.publicId;
    const destroysBeforeDelete = destroyCalls.length;
    // "Giữ lại" và phím Escape đều đóng khung xác nhận và trả focus về nút "Xóa ảnh" (không rơi về đầu trang).
    await page.getByRole('button', { name: 'Giữ lại' }).click();
    await expect(page.getByRole('button', { name: 'Xóa ảnh' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.avatar-confirm .button-danger')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.avatar-confirm')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Xóa ảnh' })).toBeFocused();
    assert.equal(destroyCalls.length, destroysBeforeDelete);
    await page.getByRole('button', { name: 'Xóa ảnh' }).click();
    await page.locator('.avatar-confirm .button-danger').click();
    await expect(page.locator(STATUS)).toContainText('Đã xóa ảnh đại diện');
    await expect(page.getByRole('button', { name: 'Chọn ảnh từ máy' })).toBeFocused();
    const deleteDestroys = destroyCalls.slice(destroysBeforeDelete);
    assert.deepEqual(deleteDestroys.map(call => [call.form.public_id, call.form.invalidate]), [[storedPhoto, 'true']]);
    await expect(page.locator('.account-trigger .avatar-monogram')).toHaveText('ÁD');

    // 8. Chọn hình có sẵn bằng bàn phím: header đổi sang hình đó, ô được đánh dấu đang chọn.
    const fox = page.getByRole('button', { name: 'Cáo chạy trail' });
    await fox.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(STATUS)).toHaveText('Đã chọn hình "Cáo chạy trail".');
    await expect(fox).toHaveAttribute('aria-pressed', 'true');
    await expect(fox).toBeFocused();
    await expectPhoto(headerImage(page), '/avatars/cao-chay.svg');
    await shot(page, '7-hinh-co-san');

    // 9. Tải ảnh lại rồi Super Admin gỡ: hộp thoại có ảnh xem trước, destroy được gọi, dòng ghi đã gỡ.
    await fileInput(page).setInputFiles(SAMPLE);
    await page.getByRole('button', { name: 'Tải ảnh lên' }).click();
    await expect(page.locator(STATUS)).toHaveText('Đã cập nhật ảnh đại diện.');
    await expect(page.getByRole('button', { name: 'Đổi ảnh' })).toBeFocused();
    // Đang có ảnh tự tải mà bấm hình có sẵn thì phải hỏi lại, vì ảnh tự tải sẽ bị xóa hẳn.
    const cat = page.getByRole('button', { name: 'Mèo chạy bộ' });
    await cat.click();
    await expect(page.getByText('Dùng hình "Mèo chạy bộ"? Ảnh bạn tự tải sẽ bị xóa hẳn khỏi máy chủ ảnh.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Dùng hình này' })).toBeFocused();
    await page.getByRole('button', { name: 'Giữ ảnh của tôi' }).click();
    await expect(cat).toBeFocused();
    await expectPhoto(headerImage(page), photoUrl);
    const adminPage = await openAs(browser, admin);
    await fakeCloudinary(adminPage, []);
    await adminPage.goto(base + '/admin', { waitUntil: 'domcontentloaded' });
    await adminPage.getByRole('button', { name: 'Người dùng', exact: true }).click();
    await adminPage.locator('#user-search').fill(ana.email);
    await adminPage.getByRole('button', { name: 'Tìm', exact: true }).click();
    const row = adminPage.locator('tr', { hasText: ana.email });
    await expectPhoto(row.locator('.runner-avatar img'), photoUrl);
    const destroysBeforeAdmin = destroyCalls.length;
    const photoBeforeAdmin = (await User.findById(ana.id).lean()).avatar.publicId;
    await row.getByRole('button', { name: 'Gỡ ảnh đại diện' }).click();
    await expect(adminPage.getByRole('img', { name: 'Ảnh đại diện hiện tại của Lê Ánh Dương' })).toBeVisible();
    await shot(adminPage, '8-admin-go-anh');
    await adminPage.getByRole('dialog').getByRole('button', { name: 'Gỡ ảnh đại diện' }).click();
    await expect(row).toContainText('Đã gỡ ảnh đại diện');
    await expect(row.getByRole('button', { name: 'Gỡ ảnh đại diện' })).toHaveCount(0);
    await expect(adminPage.locator('.user-admin-notice')).toHaveText('Đã gỡ ảnh đại diện của Lê Ánh Dương.');
    await expect(row.getByRole('button', { name: 'Khóa' })).toBeFocused();
    const adminDestroys = destroyCalls.slice(destroysBeforeAdmin);
    assert.equal(adminDestroys.length, 1);
    assert.equal(adminDestroys[0].form.public_id, photoBeforeAdmin);
    assert.equal(adminDestroys[0].form.invalidate, 'true');
    const removed = await User.findById(ana.id).lean();
    assert.equal(removed.avatar, null);
    assert.equal(String(removed.avatarRemovedBy), admin.id);

    // 10. Người 12 tuổi: thấy lời nhắc dùng hình minh họa; chưa tick "Bố mẹ đã biết" thì không chọn được ảnh.
    const kidUploads = [];
    const kidPage = await openAs(browser, kid);
    await fakeCloudinary(kidPage, kidUploads);
    await openAvatarEditor(kidPage);
    await expect(kidPage.getByText('Bạn chưa đủ 16 tuổi. Muốn tải ảnh từ máy, hãy báo bố mẹ rồi tick ô bên dưới; hoặc chọn một hình minh họa có sẵn.')).toBeVisible();
    const pick = kidPage.getByRole('button', { name: 'Chọn ảnh từ máy' });
    await expect(pick).toBeDisabled();
    const profileSaves = [];
    kidPage.on('request', request => { if (request.method() === 'PATCH' && request.url().endsWith('/auth/me')) profileSaves.push(request.url()); });
    await kidPage.getByLabel('Bố mẹ đã biết mình đổi ảnh đại diện').focus();
    await kidPage.keyboard.press('Enter');
    await kidPage.waitForTimeout(600);
    assert.deepEqual(profileSaves, [], 'Enter trên ô tick không được lưu cả form hồ sơ');
    await kidPage.getByLabel('Bố mẹ đã biết mình đổi ảnh đại diện').check();
    await expect(pick).toBeEnabled();
    await shot(kidPage, '9-duoi-16');
    await fileInput(kidPage).setInputFiles(SAMPLE);
    // Bỏ tick sau khi đã chọn ảnh thì không tải lên được (không gửi xác nhận khi người dùng đã rút lại).
    await kidPage.getByLabel('Bố mẹ đã biết mình đổi ảnh đại diện').uncheck();
    await expect(kidPage.getByRole('button', { name: 'Tải ảnh lên' })).toBeDisabled();
    await kidPage.getByLabel('Bố mẹ đã biết mình đổi ảnh đại diện').check();
    await kidPage.getByRole('button', { name: 'Tải ảnh lên' }).click();
    await expect(kidPage.locator(STATUS)).toHaveText('Đã cập nhật ảnh đại diện.');
    assert.ok((await User.findById(kid.id).lean()).avatarGuardianAckAt instanceof Date);
    await expect(kidPage.locator('.avatar-guardian')).toHaveCount(0);

    // 12. Chưa khai ngày sinh: không bị gọi là "chưa đủ 16 tuổi", không bị bảo tick ô phụ huynh; có nút đưa tới ô ngày
    //     sinh. Gõ ngày sinh mà chưa lưu thì vẫn chưa tải ảnh được, vì server xét ngày sinh đã lưu.
    const unknownPage = await openAs(browser, noBirthday);
    await fakeCloudinary(unknownPage, []);
    await openAvatarEditor(unknownPage);
    await expect(unknownPage.locator('.avatar-guardian')).toContainText('chưa có ngày sinh');
    await expect(unknownPage.locator('.avatar-guardian')).not.toContainText('chưa đủ 16 tuổi');
    await expect(unknownPage.getByLabel('Bố mẹ đã biết mình đổi ảnh đại diện')).toHaveCount(0);
    await unknownPage.getByRole('button', { name: 'Thêm ngày sinh' }).click();
    await expect(unknownPage.locator('#profile-runner-birthday')).toBeFocused();
    await unknownPage.locator('#profile-runner-birthday').fill('1990-01-01');
    await expect(unknownPage.locator('.avatar-guardian')).toBeVisible();
    await expect(unknownPage.getByRole('button', { name: 'Chọn ảnh từ máy' })).toBeDisabled();
    await unknownPage.context().close();

    // 13. Ảnh đã lên Cloudinary mà bước xác nhận hỏng: bấm "Bỏ ảnh này" thì chỉ bản tải dở bị xóa trên Cloudinary, ảnh
    //     đang dùng giữ nguyên.
    const halfPage = await openAs(browser, bao);
    const halfUploads = [];
    await fakeCloudinary(halfPage, halfUploads);
    await openAvatarEditor(halfPage);
    await fileInput(halfPage).setInputFiles(SAMPLE);
    await halfPage.getByRole('button', { name: 'Tải ảnh lên' }).click();
    await expect(halfPage.locator(STATUS)).toHaveText('Đã cập nhật ảnh đại diện.');
    const savedPhoto = (await User.findById(bao.id).lean()).avatar.publicId;
    const savedUrl = await headerImage(halfPage).getAttribute('src');
    await halfPage.route(apiBase + '/auth/me/avatar', route => (route.request().method() === 'PUT' ? route.abort('internetdisconnected') : route.continue()));
    await fileInput(halfPage).setInputFiles(SAMPLE);
    await halfPage.getByRole('button', { name: 'Tải ảnh lên' }).click();
    await expect(halfPage.locator(ALERT)).toContainText('Ảnh đã lên máy chủ ảnh nhưng chưa lưu được vào hồ sơ');
    const destroysBefore = destroyCalls.length;
    await halfPage.getByRole('button', { name: 'Bỏ ảnh này' }).click();
    await expect(halfPage.locator(STATUS)).toContainText('Đã bỏ ảnh');
    assert.ok(destroyCalls.slice(destroysBefore).some(call => call.form.public_id === halfUploads[1].fields.public_id), 'bản tải dở phải bị xóa trên Cloudinary');
    assert.ok(!destroyCalls.slice(destroysBefore).some(call => call.form.public_id === savedPhoto), 'ảnh đang dùng không được bị xóa');
    assert.equal((await User.findById(bao.id).lean()).avatar?.publicId, savedPhoto);
    await expectPhoto(headerImage(halfPage), savedUrl);
    await expect(halfPage.getByRole('button', { name: 'Đổi ảnh' })).toBeFocused();
    await halfPage.unroute(apiBase + '/auth/me/avatar');

    // 14. Server từ chối ảnh (400 AVATAR_INVALID): khung xem trước được bỏ, không còn nút "Tải ảnh lên" gửi lại ảnh hỏng.
    await halfPage.route(apiBase + '/auth/me/avatar', route => (route.request().method() === 'PUT'
      ? route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Ảnh vừa tải không đạt yêu cầu: chỉ nhận ảnh JPG, PNG hoặc WebP, cạnh dài tối đa 1024px. Hãy chọn ảnh khác.', code: 'AVATAR_INVALID' }) })
      : route.continue()));
    await fileInput(halfPage).setInputFiles(SAMPLE);
    await halfPage.getByRole('button', { name: 'Tải ảnh lên' }).click();
    await expect(halfPage.locator(ALERT)).toContainText('Hãy chọn ảnh khác.');
    await expect(halfPage.getByRole('button', { name: 'Tải ảnh lên' })).toHaveCount(0);
    await expect(halfPage.getByRole('button', { name: 'Đổi ảnh' })).toBeFocused();
    await halfPage.unroute(apiBase + '/auth/me/avatar');

    // 15. Xác nhận dùng hình có sẵn: trong lúc chờ server, focus nằm trên nút đang bận (không rơi về đầu trang).
    await halfPage.route(apiBase + '/auth/me/avatar/preset', async route => { await new Promise(resolve => setTimeout(resolve, 800)); await route.continue(); });
    const shoe = halfPage.getByRole('button', { name: 'Đôi giày chạy' });
    await shoe.click();
    await halfPage.getByRole('button', { name: 'Dùng hình này' }).click();
    await expect(halfPage.getByRole('button', { name: 'Đang đổi...' })).toBeFocused();
    await expect(halfPage.locator(STATUS)).toHaveText('Đã chọn hình "Đôi giày chạy".');
    await expect(shoe).toBeFocused();
    await halfPage.context().close();

    // 11. Điện thoại 390px: khung không tràn ngang, lưới hình có sẵn vẫn 4 cột.
    const phone = await openAs(browser, bao, { viewport: { width: 390, height: 844 }, isMobile: true });
    await fakeCloudinary(phone, []);
    await openAvatarEditor(phone);
    await phone.locator('.avatar-presets').scrollIntoViewIfNeeded();
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'trang tràn ngang trên điện thoại');
    const columns = await phone.locator('.avatar-presets').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length);
    assert.equal(columns, 4);
    await shot(phone, '10-dien-thoai');
    await phone.context().close();

    assert.deepEqual(pageErrors, [], 'trang có lỗi JavaScript');
    console.log('checkAvatarUI: đạt cả 15 bước.');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser.close();
    await cleanup();
    fs.rmSync(scratch, { recursive: true, force: true });
    await mongoose.disconnect();
    server.close();
    process.exit(process.exitCode ?? 0);
  }
})();
