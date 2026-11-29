// Script dữ liệu demo (P16, scripts/seedDemo.js) chạy trên MongoDB trong bộ nhớ: chỉ chạy thử khi thiếu --apply, chạy lại
// không nhân đôi, không đụng tài khoản hay hồ sơ của người thật, và --reset chỉ xóa cuộc giữa các tài khoản demo.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
// CI không có .env: test tự đặt khóa ký JWT trước khi nạp server (giống các test chat khác).
process.env.JWT_SECRET = 'isolated-demo-seed-test-secret';
const { app } = require('../../src/backend/server');
const User = require('../../src/backend/models/User');
const RunnerProfile = require('../../src/backend/models/RunnerProfile');
const CommunityProfile = require('../../src/backend/models/CommunityProfile');
const ChatMember = require('../../src/backend/models/ChatMember');
const Conversation = require('../../src/backend/models/Conversation');
const Message = require('../../src/backend/models/Message');
const Block = require('../../src/backend/models/Block');
const Report = require('../../src/backend/models/Report');
const { createInvite } = require('../../src/backend/services/chatService');
const { PROFILE_CONSENT, CHAT_CONSENT } = require('../../src/lib/communityConsent.cjs');
const { createBackendHarness } = require('../helpers/backendHarness');
const { createChatFixtures } = require('../helpers/chatFixtures');
const { seedDemo, checkAccounts, DEMO_ACCOUNTS } = require('../../scripts/seedDemo');

const harness = createBackendHarness({ app, dbName: 'runfurther_demo_seed', monitorCommands: true });
const { member } = createChatFixtures(harness);
const PASSWORD = 'mat-khau-demo-thu-du-dai';
const MODELS = [User, RunnerProfile, CommunityProfile, ChatMember, Conversation, Message, Block, Report];
// Lệnh MongoDB làm thay đổi dữ liệu hay cấu trúc; lần chạy thử không được gửi lệnh nào trong số này.
const WRITES = new Set(['insert', 'update', 'delete', 'findAndModify', 'create', 'createIndexes', 'drop', 'dropIndexes', 'commitTransaction']);

before(harness.start);
after(harness.stop);
beforeEach(async () => { for (const model of MODELS) await model.deleteMany({}); });

async function writesDuring(action) {
  const names = [];
  const client = mongoose.connection.getClient();
  const onStart = event => names.push(event.commandName);
  client.on('commandStarted', onStart);
  let outcome;
  try { outcome = await action(); } catch (error) { outcome = error; } finally { client.off('commandStarted', onStart); }
  return { outcome, writes: names.filter(name => WRITES.has(name)) };
}

const counts = async () => Object.fromEntries(await Promise.all(MODELS.map(async model => [model.modelName, await model.countDocuments()])));
const demoUser = key => User.findOne({ email: DEMO_ACCOUNTS.find(account => account.key === key).email }).select('+passwordHash').lean();

test('thiếu --apply thì chỉ chạy thử: báo sẽ tạo gì mà không gửi một lệnh ghi nào, kể cả khi chưa có mật khẩu', async () => {
  const { outcome, writes } = await writesDuring(() => seedDemo({ apply: false }));
  assert.equal(outcome instanceof Error, false, String(outcome?.message));
  assert.deepEqual(writes, []);
  assert.equal(outcome.mode, 'DRY_RUN');
  assert.ok(outcome.steps.length > 0);
  assert.ok(outcome.steps.every(step => step.result === 'sẽ tạo'), JSON.stringify(outcome.steps));
  assert.equal(Object.values(await counts()).reduce((sum, value) => sum + value, 0), 0);
});

test('chạy thật tạo đủ dữ liệu cho kịch bản; chạy lần hai không tạo thêm, không sửa gì', async () => {
  const first = await seedDemo({ apply: true, password: PASSWORD });
  assert.equal(first.mode, 'APPLY');

  const [an, binh, chi] = await Promise.all(['an', 'binh', 'chi'].map(demoUser));
  for (const user of [an, binh, chi]) {
    assert.match(user.email, /@example\.com$/);
    assert.equal(await bcrypt.compare(PASSWORD, user.passwordHash), true);
    const profile = await CommunityProfile.findOne({ userId: user._id }).lean();
    assert.equal(profile.consentVersion, PROFILE_CONSENT.version);
    assert.match(profile.bio, /demo/i, 'người thật nhìn hồ sơ là biết tài khoản demo');
    const chat = await ChatMember.findOne({ userId: user._id }).lean();
    assert.equal(chat.consentVersion, CHAT_CONSENT.version);
    assert.equal(chat.lockedAt, null);
  }
  const handles = await CommunityProfile.find({}).sort({ handle: 1 }).distinct('handle');
  assert.deepEqual(handles, ['demo-an', 'demo-binh', 'demo-chi']);

  // An mời Bình, Bình đã chấp nhận, hai người nhắn qua lại; tin cuối của Bình nên An thấy tin chưa đọc.
  const conversation = await Conversation.findOne({ participants: { $all: [an._id, binh._id] } }).lean();
  assert.equal(conversation.status, 'ACTIVE');
  assert.equal(String(conversation.requesterId), String(an._id));
  const messages = await Message.find({ conversationId: conversation._id }).sort({ seq: 1 }).lean();
  assert.ok(messages.length >= 4, `chỉ có ${messages.length} tin`);
  assert.equal(String(messages.at(-1).senderId), String(binh._id));
  assert.deepEqual(conversation.unreadBy.map(String), [String(an._id)]);
  // Giờ các tin nằm trong quá khứ, cách nhau ít nhất một phút, để không bị tính vào giới hạn 20 tin/phút lúc demo.
  for (let i = 1; i < messages.length; i++) assert.ok(messages[i].createdAt - messages[i - 1].createdAt >= 60_000);
  assert.ok(messages.at(-1).createdAt < Date.now() - 60_000);
  // Chi chưa có cuộc nào, để lúc demo bấm "Nhắn tin" gửi lời mời mới.
  assert.equal(await Conversation.countDocuments({ participants: chi._id }), 0);

  const before = await counts();
  const consentAt = (await ChatMember.findOne({ userId: an._id }).lean()).consentAt;
  const second = await seedDemo({ apply: true, password: PASSWORD });
  assert.deepEqual(await counts(), before);
  assert.ok(second.steps.every(step => step.result === 'có sẵn'), JSON.stringify(second.steps));
  assert.deepEqual((await ChatMember.findOne({ userId: an._id }).lean()).consentAt, consentAt, 'không ghi lại thời điểm đồng ý');
  assert.equal((await demoUser('an')).passwordHash, an.passwordHash);
});

test('chỉ nhận email @example.com cho tài khoản demo', () => {
  assert.doesNotThrow(() => checkAccounts(DEMO_ACCOUNTS));
  assert.throws(() => checkAccounts([{ ...DEMO_ACCOUNTS[0], email: 'demo.an@gmail.com' }]), /example\.com/);
  assert.throws(() => checkAccounts([{ ...DEMO_ACCOUNTS[0], email: 'demo.an@example.com.vn' }]), /example\.com/);
});

test('thiếu mật khẩu hoặc mật khẩu dưới 12 ký tự thì dừng trước khi ghi bất cứ thứ gì', async () => {
  // Tài khoản demo sống trên production và người thật nhắn được cho chúng, nên mật khẩu phải đủ dài (ít nhất 12).
  for (const password of [undefined, '', '1234567', '12345678901']) {
    const { outcome, writes } = await writesDuring(() => seedDemo({ apply: true, password }));
    assert.ok(outcome instanceof Error, `mật khẩu ${JSON.stringify(password)} vẫn chạy`);
    assert.match(outcome.message, /DEMO_PASSWORD/);
    assert.deepEqual(writes, []);
  }
});

test('email demo đã bị người khác đăng ký với mật khẩu khác thì dừng, không đụng tài khoản đó', async () => {
  const stranger = await User.create({ email: 'demo.an@example.com', fullName: 'Người lạ', passwordHash: await bcrypt.hash('mat-khau-nguoi-la', 4) });
  await assert.rejects(seedDemo({ apply: true, password: PASSWORD }), /demo\.an@example\.com/);
  const after = await User.findById(stranger._id).select('+passwordHash').lean();
  assert.equal(after.passwordHash, stranger.passwordHash);
  assert.equal(after.fullName, 'Người lạ');
  assert.equal(await CommunityProfile.countDocuments({ userId: stranger._id }), 0);
  assert.equal(await ChatMember.countDocuments({ userId: stranger._id }), 0);
});

test('handle demo đã có người thật dùng thì dừng, không sửa hồ sơ của người đó', async () => {
  const real = await harness.createUser({ dob: '1990-05-01', fullName: 'Người Thật' });
  await CommunityProfile.create({ userId: real.id, handle: 'demo-chi', bio: 'Hồ sơ thật', consentAt: new Date(), consentVersion: PROFILE_CONSENT.version });
  await assert.rejects(seedDemo({ apply: true, password: PASSWORD }), /demo-chi/);
  // Dừng ở bước kiểm trước khi ghi: chưa tạo tài khoản demo nào, không để lại dữ liệu dở dang.
  assert.equal(await User.countDocuments({ email: /@example\.com$/ }), 0);
  const profile = await CommunityProfile.findOne({ handle: 'demo-chi' }).lean();
  assert.equal(String(profile.userId), real.id);
  assert.equal(profile.bio, 'Hồ sơ thật');
});

test('--reset chỉ xóa cuộc giữa các tài khoản demo; cuộc có người thật giữ nguyên; chạy thử thì chỉ đếm', async () => {
  await seedDemo({ apply: true, password: PASSWORD });
  const [an, chi] = await Promise.all(['an', 'chi'].map(demoUser));
  // Buổi tập demo: An mời Chi; một người thật cũng mời Chi.
  await createInvite(String(an._id), { handle: 'demo-chi', text: 'Chào Chi', clientMessageId: '00000000-0000-4000-8000-00000000c001' });
  const real = await member({ fullName: 'Người Thật' });
  const realInvite = await createInvite(real.id, { handle: 'demo-chi', text: 'Chào bạn', clientMessageId: '00000000-0000-4000-8000-00000000c002' });
  const realConversationId = realInvite.conversation.id;

  const before = await counts();
  const { outcome: dry, writes } = await writesDuring(() => seedDemo({ apply: false, reset: true }));
  assert.deepEqual(writes, []);
  assert.equal(dry.reset.conversations, 2, 'chạy thử đếm cả An–Bình và An–Chi');
  assert.deepEqual(await counts(), before);

  const result = await seedDemo({ apply: true, reset: true, password: PASSWORD });
  assert.equal(result.reset.conversations, 2);
  assert.equal(await Conversation.countDocuments({ participants: { $all: [an._id, chi._id] } }), 0);
  assert.equal(await Message.countDocuments({ text: 'Chào Chi' }), 0);
  assert.ok(await Conversation.exists({ _id: realConversationId }), 'cuộc có người thật bị xóa');
  assert.equal(await Message.countDocuments({ conversationId: realConversationId }), 1);
  // Sau khi dọn, cuộc mẫu An–Bình được tạo lại đầy đủ.
  const binh = await demoUser('binh');
  const sample = await Conversation.findOne({ participants: { $all: [an._id, binh._id] } }).lean();
  assert.equal(sample.status, 'ACTIVE');
  assert.equal(await Message.countDocuments({ conversationId: sample._id }), sample.lastSeq);
});

test('--reset không gỡ khóa nhắn tin do Super Admin đặt vì báo cáo của người thật', async () => {
  await seedDemo({ apply: true, password: PASSWORD });
  const an = await demoUser('an');
  const real = await member({ fullName: 'Người Thật Báo Cáo' });
  const invite = await createInvite(String(an._id), { handle: real.handle, text: 'Tin quấy rối', clientMessageId: '00000000-0000-4000-8000-00000000d001' });
  const report = await Report.create({ reporterId: real.id, reportedUserId: an._id, conversationId: invite.conversation.id,
    message: { seq: 1, text: 'Tin quấy rối', sentAt: new Date() }, reason: 'HARASSMENT', status: 'LOCKED' });
  await ChatMember.updateOne({ userId: an._id }, { $set: { lockedAt: new Date(), lockReportId: report._id } });

  const before = await counts();
  const { outcome, writes } = await writesDuring(() => seedDemo({ apply: true, reset: true, password: PASSWORD }));
  assert.ok(outcome instanceof Error, 'phải dừng');
  assert.match(outcome.message, /khóa/);
  assert.deepEqual(writes, [], 'dừng trước mọi lệnh ghi');
  assert.deepEqual(await counts(), before);
  assert.ok((await ChatMember.findOne({ userId: an._id }).lean()).lockedAt, 'khóa của admin vẫn còn');
});

test('--reset gỡ khóa sinh ra từ báo cáo giữa các tài khoản demo với nhau (tập demo báo cáo rồi khóa)', async () => {
  await seedDemo({ apply: true, password: PASSWORD });
  const [an, binh] = await Promise.all(['an', 'binh'].map(demoUser));
  const sample = await Conversation.findOne({ participants: { $all: [an._id, binh._id] } }).lean();
  const report = await Report.create({ reporterId: binh._id, reportedUserId: an._id, conversationId: sample._id,
    message: { seq: 1, text: 'tin mẫu', sentAt: new Date() }, reason: 'SPAM', status: 'LOCKED' });
  await ChatMember.updateOne({ userId: an._id }, { $set: { lockedAt: new Date(), lockReportId: report._id } });

  const result = await seedDemo({ apply: true, reset: true, password: PASSWORD });
  assert.equal(result.reset.unlocked, 1);
  assert.equal((await ChatMember.findOne({ userId: an._id }).lean()).lockedAt, null);
  assert.equal(await Report.countDocuments({ _id: report._id }), 0);
});

test('cuộc mẫu đang bị từ chối thì dừng trước khi ghi, kể cả khi còn thiếu tài khoản demo', async () => {
  await seedDemo({ apply: true, password: PASSWORD });
  const chi = await demoUser('chi');
  await Promise.all([User.deleteOne({ _id: chi._id }), RunnerProfile.deleteOne({ userId: chi._id }),
    CommunityProfile.deleteOne({ userId: chi._id }), ChatMember.deleteOne({ userId: chi._id })]);
  await Conversation.updateOne({}, { $set: { status: 'DECLINED' } });

  const { outcome, writes } = await writesDuring(() => seedDemo({ apply: true, password: PASSWORD }));
  assert.ok(outcome instanceof Error);
  assert.match(outcome.message, /--reset/);
  assert.deepEqual(writes, [], 'không tạo lại Chi rồi mới dừng');
  assert.equal(await User.countDocuments({ email: 'demo.chi@example.com' }), 0);
});
