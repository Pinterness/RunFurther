// Bộ dữ liệu sống cho cả nền tảng (scripts/seedDemoPlatform.js), chạy trên MongoDB trong bộ nhớ qua đúng REST API của
// app: chạy thử không ghi gì, chạy thật dựng đủ các trạng thái giải và tài khoản, chạy lại không nhân đôi, dừng trước
// khi ghi nếu email, tổ chức hay giải "demo" đã thuộc về người khác, và không bao giờ đụng vé của người thật.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
process.env.JWT_SECRET = 'isolated-demo-platform-test-secret';
const { app } = require('../src/backend/server');
const User = require('../src/backend/models/User');
const Organization = require('../src/backend/models/Organization');
const OrganizerApplication = require('../src/backend/models/OrganizerApplication');
const Event = require('../src/backend/models/Event');
const EventCategory = require('../src/backend/models/EventCategory');
const EventAccount = require('../src/backend/models/EventAccount');
const Registration = require('../src/backend/models/Registration');
const Booking = require('../src/backend/models/Booking');
const VolunteerApplication = require('../src/backend/models/VolunteerApplication');
const SupportTicket = require('../src/backend/models/SupportTicket');
const CommunityProfile = require('../src/backend/models/CommunityProfile');
const EventImage = require('../src/backend/models/EventImage');
const { DEMO_BANNERS, bannerCaption } = require('../src/lib/imageCredits.cjs');
const { createBackendHarness } = require('./helpers/backendHarness');
const { seedDemoPlatform, ACCOUNTS, EVENTS, COMMUNITY, POSTS, COMMENTS, FOLLOWS, FORUM, vnAt } = require('../scripts/seedDemoPlatform');
const demoSeed = require('../scripts/seedDemoPlatform');
const PostComment = require('../src/backend/models/PostComment');
const Follow = require('../src/backend/models/Follow');
const ChatMember = require('../src/backend/models/ChatMember');
const Post = require('../src/backend/models/Post');
const PostLike = require('../src/backend/models/PostLike');
const PostReport = require('../src/backend/models/PostReport');

const harness = createBackendHarness({ app, dbName: 'runfurther_dev', monitorCommands: true });
const PASSWORD = 'mat-khau-demo-nen-tang';
const ADMIN = { email: 'quan-tri@test.local', password: 'mat-khau-quan-tri-thu' };
const NOW = new Date();
const DAY = 24 * 3600 * 1000;
const WRITES = new Set(['insert', 'update', 'delete', 'findAndModify', 'create', 'createIndexes', 'drop', 'commitTransaction']);
const SLUG = {
  demPho: 'demo-dem-pho-10k-2026', truongTien: 'demo-nhip-cau-truong-tien-21k', suongSom: 'demo-suong-som-ha-noi-10k-2027',
  quyNhon: 'demo-bien-xanh-quy-nhon-10k', daLat: 'demo-rung-thong-da-lat-trail-2027', boHo: 'demo-bo-ho-xuan-2027',
  vungTau: 'demo-gio-bien-vung-tau-10k', canGio: 'demo-can-gio-rung-ngap-man-half',
};

before(async () => {
  await harness.start();
  await User.create({ email: ADMIN.email, fullName: 'Quản trị thử', passwordHash: await bcrypt.hash(ADMIN.password, 4), systemRole: 'SUPER_ADMIN' });
});
after(harness.stop);

const options = extra => ({ base: harness.baseUrl(), password: PASSWORD, adminEmail: ADMIN.email, adminPassword: ADMIN.password, now: NOW, log: () => {}, ...extra });
const event = slug => Event.findOne({ slug }).lean();
const demoUser = key => User.findOne({ email: `demo.${key}@example.com` }).lean();
const vnClock = date => new Date(new Date(date).getTime() + 7 * 3600 * 1000).toISOString().slice(11, 16);
async function writesDuring(action) {
  const names = [];
  const client = mongoose.connection.getClient();
  const onStart = item => names.push(item.commandName);
  client.on('commandStarted', onStart);
  let outcome;
  try { outcome = await action(); } catch (error) { outcome = error; } finally { client.off('commandStarted', onStart); }
  return { outcome, writes: names.filter(name => WRITES.has(name)) };
}
async function counts() {
  const models = [User, Organization, OrganizerApplication, Event, EventCategory, EventAccount, Registration, Booking, VolunteerApplication, SupportTicket, CommunityProfile, EventImage, Post, PostLike, PostReport, PostComment, Follow];
  return Object.fromEntries(await Promise.all(models.map(async model => [model.modelName, await model.countDocuments()])));
}

test('chạy thử chỉ đọc: báo sẽ tạo gì, không gửi lệnh ghi nào, không cần mật khẩu', async () => {
  const { outcome, writes } = await writesDuring(() => seedDemoPlatform(options({ apply: false, password: undefined, adminPassword: undefined })));
  assert.equal(outcome instanceof Error, false, String(outcome?.message));
  assert.deepEqual(writes, []);
  assert.equal(outcome.mode, 'DRY_RUN');
  assert.ok(outcome.steps.length >= ACCOUNTS.length + EVENTS.length + COMMUNITY.length + POSTS.length + COMMENTS.length + FOLLOWS.length + FORUM.posts.length);
  assert.ok(outcome.steps.every(step => step.result === 'sẽ tạo'), JSON.stringify(outcome.steps.filter(step => step.result !== 'sẽ tạo')));
});

test('chạy thật thiếu tài khoản Super Admin hay mật khẩu ngắn thì dừng trước khi ghi', async () => {
  for (const extra of [{ adminPassword: undefined }, { adminPassword: 'sai-mat-khau-quan-tri' }, { password: 'ngan-qua' }]) {
    const { outcome, writes } = await writesDuring(() => seedDemoPlatform(options({ apply: true, ...extra })));
    assert.ok(outcome instanceof Error, JSON.stringify(extra));
    assert.deepEqual(writes, [], JSON.stringify(extra));
  }
});

test('mốc giờ tròn theo giờ Việt Nam', () => {
  const at = vnAt(new Date('2026-11-29T07:37:12Z'), 2, '05:00');
  assert.equal(at.toISOString(), '2026-11-30T22:00:00.000Z'); // 05:00 ngày 1/12 giờ Việt Nam
});

test('Task 6 · rào DB từ chối host ngoài máy và sai tên DB trước khi kết nối', async () => {
  assert.equal(typeof demoSeed.connectDemoDatabase, 'function', 'Chưa có rào DB dev trước kết nối');
  let connected = 0;
  const connect = async () => { connected++; };
  for (const uri of [undefined, '', 'mongodb+srv://example.invalid/runfurther_dev', 'mongodb://example.invalid/runfurther_dev', 'mongodb://127.0.0.1/production', 'mongodb://localhost/runfurther_dev?dbName=production', 'mongodb://localhost.evil.invalid/runfurther_dev', 'mongodb://127.0.0.1,example.invalid/runfurther_dev', 'mongodb://localhost/runfurther_dev#production']) {
    await assert.rejects(demoSeed.connectDemoDatabase(uri, { connect }), /Chỉ cho phép/);
  }
  assert.equal(connected, 0, 'Không được kết nối khi rào từ chối');
  for (const uri of ['mongodb://127.0.0.1:27017/runfurther_dev?replicaSet=rs0', 'mongodb://localhost/runfurther_dev']) await demoSeed.connectDemoDatabase(uri, { connect });
  assert.equal(connected, 2);
});

test('Task 6 · gọi hàm seed trực tiếp cũng từ chối DB sai và API ngoài máy trước lệnh ghi', async () => {
  const originalName = mongoose.connection.name;
  try {
    mongoose.connection.name = 'production';
    const rejected = await writesDuring(() => seedDemoPlatform(options({ apply: true })));
    assert.match(rejected.outcome.message, /Chỉ cho phép/); assert.deepEqual(rejected.writes, []);
  } finally { mongoose.connection.name = originalName; }
  const rejected = await writesDuring(() => seedDemoPlatform(options({ apply: true, base: 'https://example.invalid/api' })));
  assert.match(rejected.outcome.message, /Chỉ cho phép API dev/); assert.deepEqual(rejected.writes, []);
});

test('chạy thật dựng đủ các trạng thái; chạy lại không tạo thêm, không sửa gì', async () => {
  const first = await seedDemoPlatform(options({ apply: true }));
  assert.equal(first.mode, 'APPLY');

  const users = await User.find({ email: { $in: ACCOUNTS.map(item => item.email) } }).select('+passwordHash').lean();
  assert.equal(users.length, ACCOUNTS.length);
  assert.ok(await bcrypt.compare(PASSWORD, users[0].passwordHash));
  const statuses = (await OrganizerApplication.find({ userId: { $in: users.map(user => user._id) } }).lean()).map(item => item.status).sort();
  assert.deepEqual(statuses, ['APPROVED', 'APPROVED', 'PENDING', 'REJECTED']);
  const orgs = await Organization.find({ slug: /^demo-/ }).lean();
  assert.equal(orgs.length, 2);
  assert.ok(orgs.every(org => org.type === 'ENTERPRISE' && org.expiresAt == null));

  const expected = {
    [SLUG.demPho]: 'REGISTRATION_OPEN', [SLUG.suongSom]: 'REGISTRATION_OPEN', [SLUG.truongTien]: 'REGISTRATION_CLOSED',
    [SLUG.quyNhon]: 'COMPLETED', [SLUG.daLat]: 'PUBLISHED', [SLUG.boHo]: 'DRAFT', [SLUG.vungTau]: 'CANCELLED', [SLUG.canGio]: 'PUBLISHED',
  };
  for (const [slug, status] of Object.entries(expected)) assert.equal((await event(slug))?.status, status, slug);
  for (const slug of Object.values(SLUG)) {
    const item = await event(slug);
    assert.ok(item.description?.includes('\n'), `${slug}: thiếu mô tả giữ xuống dòng`);
    assert.equal(item.schedule?.find(row => row.label.includes('Xuất phát'))?.time, vnClock(item.dateInfo.raceDate), `${slug}: giờ xuất phát đầu tiên phải lấy từ raceDate`);
    assert.ok(item.kitPickup?.place && item.kitPickup?.from < item.kitPickup?.to, `${slug}: thiếu nơi và khoảng nhận kit`);
    assert.ok(item.benefits?.length > 0, `${slug}: thiếu quyền lợi`);
    assert.ok(item.addons?.some(row => row.enabled && row.price === 230000), `${slug}: thiếu giá gói ảnh riêng`);
    assert.ok(item.addons?.some(row => !row.enabled), `${slug}: thiếu ví dụ gói tắt`);
    assert.equal(item.startTime, undefined);
  }
  assert.equal((await event(SLUG.canGio)).moderation.state, 'HIDDEN');

  // Mỗi giải một ảnh bìa riêng, do chính chủ giải tải lên, mở được qua API ảnh; có dòng ghi nguồn tương ứng.
  for (const slug of Object.values(SLUG)) {
    const item = await event(slug);
    const match = /^\/api\/media\/images\/([a-f0-9]{24})$/.exec(item.bannerUrl || '');
    assert.ok(match, `${slug}: ${item.bannerUrl}`);
    const image = await EventImage.findById(match[1]).lean();
    assert.equal(image.kind, 'banner');
    assert.equal(String(image.ownerId), String(item.createdBy));
    assert.ok(DEMO_BANNERS.some(credit => credit.slug === slug), slug);
  }
  const served = await fetch(harness.baseUrl() + (await event(SLUG.quyNhon)).bannerUrl.replace(/^\/api/, ''));
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/webp');

  // Giờ tròn: chạy sáng 05:00, chạy đêm 19:30, đóng đăng ký 23:59 (giờ Việt Nam).
  assert.equal(vnClock((await event(SLUG.suongSom)).dateInfo.raceDate), '05:00');
  assert.equal(vnClock((await event(SLUG.demPho)).dateInfo.raceDate), '19:30');
  assert.equal(vnClock((await event(SLUG.suongSom)).dateInfo.registrationEnd), '23:59');
  // Ngày chạy vào cuối tuần: Chủ nhật, riêng giải chạy đêm là thứ Bảy.
  const vnWeekday = date => new Date(new Date(date).getTime() + 7 * 3600 * 1000).getUTCDay();
  for (const slug of Object.values(SLUG)) assert.equal(vnWeekday((await event(slug)).dateInfo.raceDate), slug === SLUG.demPho ? 6 : 0, slug);
  // Tuổi tối thiểu theo cự ly.
  const minAges = Object.fromEntries((await EventCategory.find({ eventId: (await event(SLUG.suongSom))._id }).lean()).map(item => [item.code, item.rules?.minAge]));
  assert.deepEqual(minAges, { '3K': 7, '5K': 10, '10K': 14, '21K': 16 });

  // Không nhận tiền thật cho giải demo: mọi cự ly của giải đang mở bán đều miễn phí.
  for (const slug of [SLUG.demPho, SLUG.suongSom]) {
    const prices = (await EventCategory.find({ eventId: (await event(slug))._id }).lean()).map(item => item.price);
    assert.ok(prices.every(price => price === 0), `${slug}: ${prices}`);
  }

  // Cự ly kín suất, số đã bán khớp số vé thật.
  const suongSom = await event(SLUG.suongSom);
  const limited = await EventCategory.findOne({ eventId: suongSom._id, code: '5K' }).lean();
  assert.equal(limited.quotaSold, limited.quotaTotal);
  for (const category of await EventCategory.find({ eventId: suongSom._id }).lean()) {
    assert.equal(category.quotaSold, await Registration.countDocuments({ categoryId: category._id }), category.code);
  }

  const truongTien = await event(SLUG.truongTien);
  assert.ok(truongTien.dateInfo.registrationEnd < NOW);
  // Giải sắp chạy: đang đợt phát kit, check-in để dành sáng ngày chạy.
  assert.equal(await Registration.countDocuments({ eventId: truongTien._id, 'logistics.hasCheckedIn': true }), 0);
  assert.equal(await Registration.countDocuments({ eventId: truongTien._id, 'logistics.raceKitIssued': true }), 3);

  // Giải đã chạy xong: kết quả có cả nam và nữ ở mỗi cự ly, hạng 1 của 10K là người nhanh nhất cự ly đó.
  const quyNhon = await event(SLUG.quyNhon);
  assert.ok(quyNhon.dateInfo.raceDate < NOW);
  const finished = await Registration.find({ eventId: quyNhon._id }).populate('categoryId', 'code').lean();
  assert.equal(finished.length, 10);
  // 9 người về đích, 1 người nhận kit nhưng không xuất phát (không check-in, không kết quả).
  const timed = finished.filter(item => item.finishResult?.chipTime);
  assert.equal(timed.length, 9);
  assert.ok(timed.every(item => /^\d{1,3}:[0-5]\d:[0-5]\d$/.test(item.finishResult.chipTime)));
  assert.equal(finished.filter(item => item.logistics.raceKitIssued).length, 10);
  assert.equal(finished.filter(item => item.logistics.hasCheckedIn).length, 9);
  assert.equal(finished.find(item => !item.finishResult?.chipTime).logistics.hasCheckedIn, false);
  for (const code of ['5K', '10K']) {
    const genders = new Set(timed.filter(item => item.categoryId.code === code).map(item => item.runnerProfile.gender));
    assert.equal(genders.size, 2, `${code}: ${[...genders]}`);
  }
  const tenK = await EventCategory.findOne({ eventId: quyNhon._id, code: '10K' }).lean();
  const results = await harness.request(`/events/${quyNhon.slug}/results?categoryId=${tenK._id}`);
  assert.equal(results.status, 200);
  assert.equal(results.body.results[0].chipTime, '0:44:58');

  const demPho = await event(SLUG.demPho);
  const volunteers = await VolunteerApplication.find({ eventId: demPho._id }).lean();
  assert.deepEqual(volunteers.map(item => item.status).sort(), ['APPROVED', 'PENDING', 'REJECTED']);
  // Tình nguyện viên không đồng thời có vé chạy ở giải mình trực.
  for (const volunteer of volunteers) assert.equal(await Registration.exists({ eventId: demPho._id, userId: volunteer.userId }), null, volunteer.applicant.email);
  const tickets = await SupportTicket.find({ userId: { $in: users.map(user => user._id) } }).lean();
  assert.deepEqual(tickets.map(item => item.status).sort(), ['CLOSED', 'OPEN']);
  assert.equal(await CommunityProfile.countDocuments({ userId: { $in: users.map(user => user._id) } }), COMMUNITY.length);
  // Bảng tin có bài thật của người đã bật hồ sơ, có lượt thích, và một báo cáo đang chờ trong hàng chờ /admin/posts.
  assert.equal(await Post.countDocuments({ authorId: { $in: users.map(user => user._id) }, eventId: null }), POSTS.length);
  // P27: bình luận dưới bài, quan hệ theo dõi, và diễn đàn của một giải đang mở.
  assert.equal(await PostComment.countDocuments(), COMMENTS.length);
  const commentTotal = (await Post.find().select({ commentCount: 1 }).lean()).reduce((sum, item) => sum + item.commentCount, 0);
  assert.equal(commentTotal, COMMENTS.length);
  assert.equal(await Follow.countDocuments(), FOLLOWS.length);
  const forumEvent = await event(FORUM.event);
  assert.equal(await Post.countDocuments({ eventId: forumEvent._id }), FORUM.posts.length);
  assert.equal(await PostLike.countDocuments(), POSTS.reduce((sum, item) => sum + (item.likes?.length ?? 0), 0));
  const likeTotal = (await Post.find().select({ likeCount: 1 }).lean()).reduce((sum, item) => sum + item.likeCount, 0);
  assert.equal(likeTotal, await PostLike.countDocuments());
  assert.deepEqual((await PostReport.find().lean()).map(item => item.status), ['OPEN']);
  const seededFeed = await harness.request('/posts', { as: { token: jwt.sign({ sub: String(users[0]._id) }, process.env.JWT_SECRET) } });
  assert.equal(seededFeed.status, 200);
  assert.ok(seededFeed.body.posts.length >= Math.min(POSTS.length, 20));

  const listed = (await harness.request('/events?upcoming=true&limit=50')).body.events.map(item => item.slug);
  assert.ok(listed.includes(SLUG.suongSom) && listed.includes(SLUG.daLat));
  for (const hidden of [SLUG.boHo, SLUG.vungTau, SLUG.canGio]) assert.ok(!listed.includes(hidden), hidden);

  await Event.updateOne({ slug: SLUG.daLat }, { $set: { description: 'Nội dung chủ giải đã sửa.\nGiữ nguyên khi chạy lại.', addons: [] } });
  const cleared = { description: '', schedule: [], kitPickup: {}, benefits: [], addons: [] };
  const emptyEvent = await Event.findOne({ slug: SLUG.boHo });
  const owner = await User.findById(emptyEvent.createdBy).lean();
  const token = jwt.sign({ sub: String(owner._id) }, process.env.JWT_SECRET);
  const erased = await harness.request('/admin/events/' + emptyEvent._id, { method: 'PATCH', as: { token }, body: cleared });
  assert.equal(erased.status, 200, JSON.stringify(erased.body));
  const before = await counts();
  const { outcome: second, writes } = await writesDuring(() => seedDemoPlatform(options({ apply: true })));
  assert.deepEqual(writes, [], 'Chạy lại không ghi gì khi các trường nội dung đã có');
  assert.equal((await event(SLUG.daLat)).description, 'Nội dung chủ giải đã sửa.\nGiữ nguyên khi chạy lại.');
  assert.deepEqual((await event(SLUG.daLat)).addons, []);
  const afterClear = await event(SLUG.boHo);
  for (const [key, value] of Object.entries(cleared)) assert.deepEqual(afterClear[key], value, 'D1 · seed phải giữ nội dung đã xóa: ' + key);
  assert.deepEqual(await counts(), before);
  assert.ok(second.steps.every(step => step.result === 'có sẵn'), JSON.stringify(second.steps.filter(step => step.result !== 'có sẵn')));
});

test('chạy lại sau buổi demo: bài đã bị Super Admin ẩn thì bỏ qua, không dừng giữa chừng, không bỏ ẩn', async () => {
  // Chạy sau test dựng dữ liệu ở trên. Bài đầu tiên có lượt thích; giả lập buổi demo: admin ẩn bài, một người bỏ thích.
  const first = POSTS[0];
  const post = await Post.findOne({ text: first.text }).lean();
  await Post.updateOne({ _id: post._id }, { $set: { hiddenAt: new Date() } });
  const liker = await demoUser(first.likes[0]);
  await PostLike.deleteOne({ postId: post._id, userId: liker._id });

  const again = await seedDemoPlatform(options({ apply: true }));
  const step = again.steps.find(item => item.step === 'bài cộng đồng' && item.result === 'bị ẩn, bỏ qua');
  assert.ok(step, JSON.stringify(again.steps.filter(item => item.step === 'bài cộng đồng')));
  assert.ok((await Post.findById(post._id).lean()).hiddenAt, 'seed không được bỏ ẩn bài');
  assert.equal(await PostLike.exists({ postId: post._id, userId: liker._id }), null);

  // Sau buổi demo: runner02 bị Super Admin khóa, runner01 tắt hồ sơ (mất mọi quan hệ theo dõi). Chạy lại seed không được
  // dừng giữa chừng khi gặp lệnh bị từ chối; lệnh nào không làm được thì ghi "bỏ qua" (soát chuyên gia 30-11).
  const locked = await demoUser('runner02');
  await ChatMember.updateOne({ userId: locked._id }, { $set: { lockedAt: new Date() } }, { upsert: true });
  await require('../src/backend/services/communityService').deleteMine((await demoUser('runner01'))._id);
  const third = await seedDemoPlatform(options({ apply: true }));
  assert.ok(third.steps.some(item => item.step === 'theo dõi' && item.result.includes('bỏ qua')), JSON.stringify(third.steps.filter(item => item.step === 'theo dõi')));
});

test('lịch đúng thứ tự và đúng thứ trong tuần dù seed vào bất kỳ ngày nào', () => {
  for (let day = 0; day < 7; day++) {
    for (const hour of [1, 16]) {
      const now = new Date(Date.UTC(2026, 10, 30 + day, hour));
      for (const item of EVENTS) {
        for (const dates of [item.open(now), ...(item.final ? [item.final(now)] : [])]) {
          const where = `${item.slug} @ ${now.toISOString()}`;
          assert.ok(dates.registrationStart < dates.registrationEnd && dates.registrationEnd <= dates.raceDate, where);
          const weekday = new Date(dates.raceDate.getTime() + 7 * 3600 * 1000).getUTCDay();
          assert.equal(weekday, item.slug === SLUG.demPho ? 6 : 0, where);
        }
        // Giải cần đặt vé lúc dựng thì khung đăng ký phải đang mở.
        if (item.tickets?.length) assert.ok(item.open(now).registrationStart <= now && item.open(now).registrationEnd > now, item.slug);
      }
    }
  }
});

test('chạy lại vào ngày khác không dời lịch giải còn hạn (người thật có thể đã đăng ký theo ngày đó)', async () => {
  const before = await event(SLUG.suongSom);
  await seedDemoPlatform(options({ apply: true, now: new Date(NOW.getTime() + 3 * DAY) }));
  assert.deepEqual((await event(SLUG.suongSom)).dateInfo.raceDate, before.dateInfo.raceDate);
});

test('dòng ghi nguồn dưới ảnh bìa: tác giả và giấy phép, hoặc nhãn ảnh AI', () => {
  assert.equal(bannerCaption(SLUG.truongTien), 'Ảnh: watchsmart, CC BY 2.0');
  assert.equal(bannerCaption(SLUG.daLat), 'Ảnh minh họa tạo bằng AI');
  assert.equal(bannerCaption('cantho-heritage-marathon'), null);
  assert.ok(DEMO_BANNERS.every(item => item.author ? item.title && item.source && item.licenseUrl : /AI/.test(item.license)));
});

test('chạy lại khi giải đang mở đã quá hạn mà còn thiếu vé: mở lại khung giờ rồi đặt đủ vé', async () => {
  const suongSom = await event(SLUG.suongSom);
  const runner = await demoUser('runner04');
  const registration = await Registration.findOne({ eventId: suongSom._id, userId: runner._id }).lean();
  // Giả lập lần chạy trước hỏng: thiếu vé của runner04, và hạn đăng ký đã qua.
  await Promise.all([Registration.deleteOne({ _id: registration._id }), Booking.deleteOne({ _id: registration.payment.bookingId })]);
  await EventCategory.updateOne({ _id: registration.categoryId }, { $inc: { quotaSold: -1 } });
  await Event.updateOne({ _id: suongSom._id }, { $set: { 'dateInfo.registrationStart': new Date(NOW - 5 * DAY), 'dateInfo.registrationEnd': new Date(NOW - DAY) } });

  await seedDemoPlatform(options({ apply: true }));
  assert.ok(await Registration.exists({ eventId: suongSom._id, userId: runner._id }));
  const after = await event(SLUG.suongSom);
  assert.equal(after.status, 'REGISTRATION_OPEN');
  assert.ok(after.dateInfo.registrationEnd > NOW);
});

test('chạy lại khi giải đã kết thúc mà còn thiếu check-in: mở lại cho cổng nhân sự rồi trả về COMPLETED và ngày cũ', async () => {
  // Cổng nhân sự chỉ nhận giải đang hoạt động (PR #26), nên phải mở lại trước khi bù lượt check-in còn thiếu.
  const quyNhon = await event(SLUG.quyNhon);
  const runner = await demoUser('runner01');
  await Registration.updateOne({ eventId: quyNhon._id, userId: runner._id }, { $set: { 'logistics.hasCheckedIn': false }, $unset: { 'logistics.checkedInAt': 1 } });

  await seedDemoPlatform(options({ apply: true }));
  assert.equal((await Registration.findOne({ eventId: quyNhon._id, userId: runner._id }).lean()).logistics.hasCheckedIn, true);
  const after = await event(SLUG.quyNhon);
  assert.equal(after.status, 'COMPLETED');
  assert.deepEqual(after.dateInfo.raceDate, quyNhon.dateInfo.raceDate);
});

test('không ghi kết quả vào vé của người thật trong giải demo', async () => {
  const quyNhon = await event(SLUG.quyNhon);
  const demo = await Registration.findOne({ eventId: quyNhon._id }).lean();
  const real = await harness.createUser({ fullName: 'Người Thật' });
  const { _id, finishResult, ...copy } = demo;
  const realTicket = await Registration.create({ ...copy, userId: real.id, bibNumber: demo.bibNumber + 'R', qrToken: demo.qrToken + 'R',
    payment: { ...demo.payment, bookingId: new mongoose.Types.ObjectId() }, runnerProfile: { ...demo.runnerProfile, fullName: 'Người Thật' } });

  await seedDemoPlatform(options({ apply: true }));
  assert.equal((await Registration.findById(realTicket._id).lean()).finishResult?.chipTime ?? null, null);
  await Registration.deleteOne({ _id: realTicket._id });
});

test('giải demo đã thuộc người khác, hay bị Super Admin tạm ngừng, thì dừng trước khi ghi', async () => {
  const boHo = await event(SLUG.boHo);
  const stranger = await harness.createUser({ fullName: 'Chủ giải khác' });
  // createdBy là immutable trong schema nên Mongoose bỏ qua $set; ghi thẳng vào collection để giả lập.
  await Event.collection.updateOne({ _id: boHo._id }, { $set: { createdBy: new mongoose.Types.ObjectId(stranger.id) } });
  let attempt = await writesDuring(() => seedDemoPlatform(options({ apply: true })));
  assert.ok(attempt.outcome instanceof Error);
  assert.match(attempt.outcome.message, new RegExp(SLUG.boHo));
  assert.deepEqual(attempt.writes, []);
  await Event.collection.updateOne({ _id: boHo._id }, { $set: { createdBy: boHo.createdBy } });

  await Event.updateOne({ _id: boHo._id }, { $set: { moderation: { state: 'SUSPENDED', reason: 'Quyết định thật của Super Admin' } } });
  attempt = await writesDuring(() => seedDemoPlatform(options({ apply: true })));
  assert.ok(attempt.outcome instanceof Error);
  assert.match(attempt.outcome.message, /tạm ngừng/);
  assert.deepEqual(attempt.writes, []);
  assert.equal((await event(SLUG.boHo)).moderation.state, 'SUSPENDED');
  await Event.updateOne({ _id: boHo._id }, { $set: { moderation: boHo.moderation } });
});

test('giải đã tạo với tên cũ (còn chữ Demo) thì chạy lại đổi sang tên mới qua API của chủ giải', async () => {
  const daLat = await event(SLUG.daLat);
  await Event.updateOne({ _id: daLat._id }, { $set: { name: daLat.name + ' (Demo)' } });
  await seedDemoPlatform(options({ apply: true }));
  assert.equal((await event(SLUG.daLat)).name, EVENTS.find(item => item.slug === SLUG.daLat).name);
});

test('email demo đã bị người khác đăng ký thì dừng trước khi ghi, không đụng tài khoản đó', async () => {
  const email = ACCOUNTS[ACCOUNTS.length - 1].email;
  await User.deleteOne({ email });
  const stranger = await User.create({ email, fullName: 'Người lạ', passwordHash: await bcrypt.hash('mat-khau-nguoi-la-khac', 4) });
  const { outcome, writes } = await writesDuring(() => seedDemoPlatform(options({ apply: true })));
  assert.ok(outcome instanceof Error);
  assert.match(outcome.message, new RegExp(email.replace(/\./g, '\\.')));
  assert.deepEqual(writes, []);
  assert.equal((await User.findById(stranger._id).lean()).fullName, 'Người lạ');
});

test('chỉ nhận email @example.com và slug demo-; tên hiển thị không ghi Demo (quyết định 30-11)', () => {
  assert.ok(ACCOUNTS.every(account => /^[a-z0-9.]+@example\.com$/.test(account.email)));
  assert.ok(EVENTS.every(item => item.slug.startsWith('demo-') && !/demo/i.test(item.name)));
});
