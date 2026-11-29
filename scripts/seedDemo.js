// Dữ liệu demo cho buổi bảo vệ (P16): ba người chạy có hồ sơ cộng đồng, đã đồng ý nhắn tin, và một cuộc trò chuyện mẫu.
//
// Rào chắn, vì script có thể chạy trên Atlas đang có dữ liệu thật:
// - Thiếu --apply thì chỉ chạy thử: đọc và in kế hoạch, không gửi lệnh ghi nào (kết nối tắt autoIndex, autoCreate).
// - Chỉ làm việc với ba email @example.com cố định. Email demo đã có thì phải khớp DEMO_PASSWORD, không thì dừng
//   (repo công khai, người lạ có thể đăng ký trước địa chỉ này).
// - Handle demo đã thuộc người khác thì dừng trước khi ghi. Không sửa hay xóa dữ liệu của tài khoản nào khác.
// - Chạy lại không nhân đôi: từng bước tự kiểm "đã có chưa"; tin nhắn dùng clientMessageId cố định.
// - Mọi thao tác đi qua service thật (communityService, chatService), nên luật 16 tuổi, đồng ý, pairKey, seq được áp
//   như khi người dùng bấm trên web.
// - --reset (để tập demo nhiều lần) chỉ xóa cuộc trò chuyện mà mọi người tham gia đều là tài khoản demo, cùng tin,
//   báo cáo và lượt chặn giữa họ, và chỉ gỡ khóa nhắn tin sinh ra từ chính các báo cáo bị xóa đó. Khóa do Super Admin
//   đặt vì báo cáo của người thật thì không gỡ: script dừng để người chạy tự quyết.
// - Mọi kiểm tra (email, handle, khóa, cuộc mẫu bị từ chối hay chặn) chạy xong trước lệnh ghi đầu tiên.
//
// Dùng (sao lưu Atlas trước, DEPLOYMENT.md mục 9):
//   node scripts/seedDemo.js [--apply] [--reset]                              (database dev trong .env)
//   node --env-file=.env.atlas.local scripts/seedDemo.js [--apply] [--reset]  (Atlas)
// Mật khẩu chung của ba tài khoản lấy từ biến môi trường DEMO_PASSWORD (ít nhất 8 ký tự), chỉ cần khi --apply.
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../src/backend/models/User');
const RunnerProfile = require('../src/backend/models/RunnerProfile');
const CommunityProfile = require('../src/backend/models/CommunityProfile');
const ChatMember = require('../src/backend/models/ChatMember');
const Conversation = require('../src/backend/models/Conversation');
const Message = require('../src/backend/models/Message');
const Block = require('../src/backend/models/Block');
const Report = require('../src/backend/models/Report');
const { pairKeyOf } = require('../src/backend/models/Conversation');
const transaction = require('../src/backend/services/transaction');
const { profileData } = require('../src/backend/services/runnerProfileService');
const communityService = require('../src/backend/services/communityService');
const chatService = require('../src/backend/services/chatService');
const { PROFILE_CONSENT, CHAT_CONSENT } = require('../src/lib/communityConsent.cjs');
const { describeTarget } = require('./seedSupportKnowledge');

// Dài hơn mức 8 ký tự lúc đăng ký: email demo nằm công khai trong repo, và người thật nhắn được cho tài khoản demo,
// nên ai đoán được mật khẩu là đọc được tin của họ.
const PASSWORD_MIN_LENGTH = 12;
const BCRYPT_ROUNDS = 12; // như lúc đăng ký thật
const MINUTE = 60 * 1000;

// Năm sinh 1996–1998: đủ 16 tuổi, và dưới 50 nên không cần bước xác nhận ngày sinh. Bio ghi rõ là tài khoản demo để
// người thật xem /community biết đây không phải người chạy thật.
const DEMO_ACCOUNTS = Object.freeze([
  { key: 'an', email: 'demo.an@example.com', fullName: 'Lê Minh An', birthday: '1996-04-12', gender: 'Nam', handle: 'demo-an',
    bio: 'Tài khoản demo của RunFurther. Chạy 10K mỗi sáng quanh hồ Gươm.' },
  { key: 'binh', email: 'demo.binh@example.com', fullName: 'Phạm Thu Bình', birthday: '1998-09-03', gender: 'Nữ', handle: 'demo-binh',
    bio: 'Tài khoản demo của RunFurther. Đang tập cho cự ly 21K đầu tiên.' },
  { key: 'chi', email: 'demo.chi@example.com', fullName: 'Đỗ Ngọc Chi', birthday: '1997-01-25', gender: 'Nữ', handle: 'demo-chi',
    bio: 'Tài khoản demo của RunFurther. Thích chạy trail cuối tuần.' },
]);

// Cuộc mẫu: An mời Bình (tin đầu đi kèm lời mời), Bình chấp nhận, rồi hai người nhắn qua lại. Tin cuối của Bình để An
// đăng nhập thấy tin chưa đọc. clientMessageId cố định nên chạy lại không tạo tin thứ hai.
const SAMPLE = Object.freeze({
  from: 'an',
  to: 'binh',
  messages: [
    { by: 'an', id: '5eed0000-0000-4000-8000-000000000001', text: 'Chào Bình, mình thấy bạn cũng đang tập 21K. Cuối tuần này bạn có chạy dài không?' },
    { by: 'binh', id: '5eed0000-0000-4000-8000-000000000002', text: 'Chào An! Sáng Chủ nhật mình chạy 15 km quanh hồ Tây, xuất phát lúc 5 giờ 30.' },
    { by: 'an', id: '5eed0000-0000-4000-8000-000000000003', text: 'Hay quá, cho mình chạy cùng nhé. Mình hay giữ pace khoảng 6 phút/km.' },
    { by: 'binh', id: '5eed0000-0000-4000-8000-000000000004', text: 'Được luôn, pace đó hợp với mình. Hẹn bạn ở cổng công viên nước nhé.' },
  ],
});

/**
 * Ném lỗi nếu một tài khoản demo không dùng tên miền example.com (tên miền dành riêng cho ví dụ, RFC 2606).
 * @param {{ email: string }[]} accounts
 */
function checkAccounts(accounts) {
  for (const { email } of accounts) {
    if (!/^[a-z0-9.]+@example\.com$/.test(email)) throw new Error(`Tài khoản demo phải dùng email @example.com: ${email}`);
  }
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    throw new Error(`Cần biến môi trường DEMO_PASSWORD dài ít nhất ${PASSWORD_MIN_LENGTH} ký tự để chạy --apply.`);
  }
}

// Transaction cần replica set; kiểm như server.js lúc khởi động, trước khi ghi.
async function checkReplicaSet() {
  const topology = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!topology.setName && topology.msg !== 'isdbgrid') throw new Error('MongoDB phải là replica set để chạy transaction.');
}

/**
 * Đọc tình trạng hiện có của ba tài khoản demo và dừng nếu có gì không thuộc về demo: email đã bị người khác đăng ký
 * (sai mật khẩu, chỉ kiểm được khi --apply), handle demo nằm ở hồ sơ của người khác. Chỉ đọc.
 */
async function preflight(accounts, { apply, password }) {
  const found = {};
  for (const account of accounts) {
    const user = await User.findOne({ email: account.email }).select({ passwordHash: 1 }).lean();
    if (user && apply && !(await bcrypt.compare(password, user.passwordHash))) {
      throw new Error(`Email ${account.email} đã có tài khoản với mật khẩu khác DEMO_PASSWORD. Dừng, không đụng tài khoản này.`);
    }
    const owner = await CommunityProfile.findOne({ handle: account.handle }).select({ userId: 1 }).lean();
    if (owner && (!user || String(owner.userId) !== String(user._id))) {
      throw new Error(`Handle ${account.handle} đang thuộc hồ sơ của người khác. Dừng, không sửa hồ sơ đó.`);
    }
    found[account.key] = user ? String(user._id) : null;
  }
  return found;
}

/**
 * Những gì --reset sẽ đụng tới, chỉ đọc: các cuộc mà mọi người tham gia đều là tài khoản demo, và báo cáo trong đó.
 * @returns {Promise<{ ids: mongoose.Types.ObjectId[], conversationIds: mongoose.Types.ObjectId[], reportIds: Set<string> }>}
 */
async function readDemoScope(userIds) {
  const ids = userIds.filter(Boolean).map(id => new mongoose.Types.ObjectId(id));
  const demo = new Set(ids.map(String));
  const touching = ids.length ? await Conversation.find({ participants: { $in: ids } }).select({ participants: 1 }).lean() : [];
  const conversationIds = touching.filter(item => item.participants.every(id => demo.has(String(id)))).map(item => item._id);
  const reports = conversationIds.length ? await Report.find({ conversationId: { $in: conversationIds } }).select({ _id: 1 }).lean() : [];
  return { ids, conversationIds, reportIds: new Set(reports.map(report => String(report._id))) };
}

// Kiểm khóa nhắn tin và cuộc mẫu trước khi ghi. Có --reset thì cuộc mẫu sẽ được dọn, nên chỉ cần xét khóa.
async function checkDemoState(found, scope, { reset }) {
  for (const member of await ChatMember.find({ userId: { $in: scope.ids }, lockedAt: { $ne: null } }).lean()) {
    const fromDemoReport = member.lockReportId && scope.reportIds.has(String(member.lockReportId));
    if (!reset) throw new Error('Có tài khoản demo đang bị khóa nhắn tin. Chạy lại với --reset nếu khóa sinh ra từ buổi tập demo.');
    if (!fromDemoReport) {
      throw new Error('Có tài khoản demo bị Super Admin khóa nhắn tin vì báo cáo ngoài các tài khoản demo. Dừng, không gỡ khóa này; xem hàng chờ báo cáo trước.');
    }
  }
  const fromId = found[SAMPLE.from], toId = found[SAMPLE.to];
  if (reset || !fromId || !toId) return;
  const sample = await Conversation.findOne({ pairKey: pairKeyOf(fromId, toId) }).select({ status: 1 }).lean();
  if (sample?.status === 'DECLINED') throw new Error('Cuộc mẫu An–Bình đang ở trạng thái từ chối. Chạy lại với --reset.');
  if (await Block.exists({ blockerId: { $in: [fromId, toId] }, blockedId: { $in: [fromId, toId] } })) {
    throw new Error('An hoặc Bình đang chặn người kia. Chạy lại với --reset.');
  }
}

async function createUser(account, password) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const profile = profileData({ birthday: account.birthday, gender: account.gender }, { required: true });
  return transaction(async session => {
    const [user] = await User.create([{ email: account.email, passwordHash, fullName: account.fullName }], { session });
    await RunnerProfile.create([{ userId: user._id, ...profile }], { session });
    return String(user._id);
  });
}

// Bước hồ sơ cộng đồng: bật lần đầu thì service tự sinh handle từ họ tên, nên bật xong mới đổi sang handle demo.
async function ensureProfile(account, userId, { apply }) {
  const current = userId ? await CommunityProfile.findOne({ userId }).select({ handle: 1 }).lean() : null;
  if (current?.handle === account.handle) return 'có sẵn';
  if (!apply) return current ? 'sẽ sửa' : 'sẽ tạo';
  if (!current) {
    await communityService.saveMine(userId, { consentVersion: PROFILE_CONSENT.version, bio: account.bio, showClub: false, showResults: false });
  }
  try {
    await communityService.saveMine(userId, { handle: account.handle });
  } catch (error) {
    throw new Error(`Không đặt được handle ${account.handle}: ${error.message}`);
  }
  return current ? 'đã sửa' : 'tạo mới';
}

// Bước đồng ý nhắn tin: chỉ gọi giveConsent khi chưa có đúng phiên bản hiện hành, vì hàm này luôn ghi lại consentAt.
async function ensureChatConsent(account, userId, { apply }) {
  const member = userId ? await ChatMember.findOne({ userId }).lean() : null;
  if (member?.consentVersion === CHAT_CONSENT.version && member.consentAt) return 'có sẵn';
  if (!apply) return 'sẽ tạo';
  await chatService.giveConsent(userId, { consentVersion: CHAT_CONSENT.version });
  return 'tạo mới';
}

/**
 * Cuộc mẫu An–Bình. Giờ của các tin lùi về quá khứ (bắt đầu 3 giờ trước, mỗi tin cách nhau vài phút): tin seed không
 * bị tính vào giới hạn 20 tin/phút lúc demo, và giao diện không hiện như gửi cùng một lúc.
 */
async function ensureSample(ids, accounts, { apply, now, sampleGone }) {
  const steps = [];
  const fromId = ids[SAMPLE.from], toId = ids[SAMPLE.to];
  const [first, ...rest] = SAMPLE.messages;
  const at = minutes => new Date(now.getTime() - 3 * 60 * MINUTE + minutes * MINUTE);
  const existing = fromId && toId && !sampleGone ? await Conversation.findOne({ pairKey: pairKeyOf(fromId, toId) }).lean() : null;


  let conversationId = existing ? String(existing._id) : null;
  if (existing) steps.push({ who: 'An–Bình', step: 'lời mời', result: 'có sẵn' });
  else if (!apply) steps.push({ who: 'An–Bình', step: 'lời mời', result: 'sẽ tạo' });
  else {
    const handle = accounts.find(account => account.key === SAMPLE.to).handle;
    const invite = await chatService.createInvite(fromId, { handle, text: first.text, clientMessageId: first.id }, { now: at(0) });
    conversationId = invite.conversation.id;
    steps.push({ who: 'An–Bình', step: 'lời mời', result: 'tạo mới' });
  }

  if (existing?.status === 'ACTIVE') steps.push({ who: 'An–Bình', step: 'chấp nhận', result: 'có sẵn' });
  else if (!apply) steps.push({ who: 'An–Bình', step: 'chấp nhận', result: 'sẽ tạo' });
  else {
    await chatService.acceptConversation(toId, conversationId, { now: at(2) });
    steps.push({ who: 'An–Bình', step: 'chấp nhận', result: 'tạo mới' });
  }

  for (const [index, message] of rest.entries()) {
    const senderId = ids[message.by];
    const step = `tin ${index + 2}`;
    const sent = conversationId && senderId ? await Message.exists({ senderId, clientMessageId: message.id }) : null;
    if (sent) steps.push({ who: 'An–Bình', step, result: 'có sẵn' });
    else if (!apply) steps.push({ who: 'An–Bình', step, result: 'sẽ tạo' });
    else {
      await chatService.sendMessage(senderId, conversationId, { text: message.text, clientMessageId: message.id }, { now: at(5 + index * 4) });
      steps.push({ who: 'An–Bình', step, result: 'tạo mới' });
    }
  }
  return steps;
}

/**
 * --reset trên phạm vi đã đọc: xóa cuộc giữa các tài khoản demo cùng tin, báo cáo, lượt chặn giữa họ, và gỡ khóa sinh
 * ra từ chính các báo cáo đó. Chạy thử thì chỉ đếm.
 * @returns {Promise<{ conversations: number, messages: number, reports: number, blocks: number, unlocked: number }>}
 */
async function resetDemo(scope, { apply }) {
  const { ids, conversationIds } = scope;
  const filters = {
    messages: [Message, { conversationId: { $in: conversationIds } }],
    reports: [Report, { conversationId: { $in: conversationIds } }],
    blocks: [Block, { blockerId: { $in: ids }, blockedId: { $in: ids } }],
  };
  const locked = { userId: { $in: ids }, lockedAt: { $ne: null }, lockReportId: { $in: [...scope.reportIds].map(id => new mongoose.Types.ObjectId(id)) } };
  const result = { conversations: conversationIds.length };
  for (const [name, [model, filter]] of Object.entries(filters)) result[name] = await model.countDocuments(filter);
  result.unlocked = await ChatMember.countDocuments(locked);
  if (!apply) return result;

  await transaction(async session => {
    await ChatMember.updateMany(locked, { $set: { lockedAt: null, lockedBy: null, lockReportId: null } }, { session });
    for (const [model, filter] of Object.values(filters)) await model.deleteMany(filter, { session });
    await Conversation.deleteMany({ _id: { $in: conversationIds } }, { session });
  });
  return result;
}

/**
 * Tạo (hoặc chỉ in kế hoạch) dữ liệu demo trên kết nối Mongoose đang mở; không tự kết nối.
 * @param {{ apply?: boolean, reset?: boolean, password?: string, now?: Date }} [options]
 * @returns {Promise<{ mode: 'DRY_RUN' | 'APPLY', reset?: object, steps: { who: string, step: string, result: string }[] }>}
 *   result: 'sẽ tạo' | 'sẽ sửa' (chạy thử), 'tạo mới' | 'đã sửa' (chạy thật), 'có sẵn'.
 */
async function seedDemo({ apply = false, reset = false, password, now = new Date() } = {}) {
  checkAccounts(DEMO_ACCOUNTS);
  if (apply) {
    checkPassword(password);
    await checkReplicaSet();
  }
  const ids = await preflight(DEMO_ACCOUNTS, { apply, password });
  const scope = await readDemoScope(Object.values(ids));
  await checkDemoState(ids, scope, { reset });
  // Chạy thật mới tạo index (database dev trống chưa có unique index pairKey, clientMessageId…); Atlas đã có sẵn.
  if (apply) for (const model of [User, RunnerProfile, CommunityProfile, ChatMember, Conversation, Message, Block, Report]) await model.createIndexes();
  const output = { mode: apply ? 'APPLY' : 'DRY_RUN' };
  if (reset) output.reset = await resetDemo(scope, { apply });

  const steps = [];
  for (const account of DEMO_ACCOUNTS) {
    const who = account.fullName;
    if (ids[account.key]) steps.push({ who, step: 'tài khoản', result: 'có sẵn' });
    else if (!apply) steps.push({ who, step: 'tài khoản', result: 'sẽ tạo' });
    else {
      ids[account.key] = await createUser(account, password);
      steps.push({ who, step: 'tài khoản', result: 'tạo mới' });
    }
    steps.push({ who, step: 'hồ sơ cộng đồng', result: await ensureProfile(account, ids[account.key], { apply }) });
    steps.push({ who, step: 'đồng ý nhắn tin', result: await ensureChatConsent(account, ids[account.key], { apply }) });
  }
  steps.push(...await ensureSample(ids, DEMO_ACCOUNTS, { apply, now, sampleGone: reset && !apply }));
  return { ...output, steps };
}

if (require.main === module) {
  require('dotenv').config();
  const apply = process.argv.includes('--apply');
  const reset = process.argv.includes('--reset');
  (async () => {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
    // Tắt tự tạo collection và index: lần chạy thử không được ghi gì, kể cả cấu trúc.
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false, autoCreate: false });
    const result = await seedDemo({ apply, reset, password: process.env.DEMO_PASSWORD });
    const target = describeTarget(process.env.MONGODB_URI, mongoose.connection.db.databaseName);
    console.log(`${result.mode} trên database "${target.database}" (${target.hosts})`);
    if (result.reset) console.log('--reset:', JSON.stringify(result.reset));
    for (const { who, step, result: outcome } of result.steps) console.log(`  ${who} · ${step}: ${outcome}`);
    if (!apply) console.log('Chưa ghi gì. Xem đúng database và host, rồi chạy lại với --apply.');
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
}

module.exports = { seedDemo, checkAccounts, DEMO_ACCOUNTS, SAMPLE };
