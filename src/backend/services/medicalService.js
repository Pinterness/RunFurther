const { createHash, randomUUID } = require('node:crypto');
const MedicalCase = require('../models/MedicalCase');
const MedicalCommand = require('../models/MedicalCommand');
const MedicalAccessLog = require('../models/MedicalAccessLog');
const MedicalStats = require('../models/MedicalStats');
const MedicalRetention = require('../models/MedicalRetention');
const Registration = require('../models/Registration');
const Station = require('../models/Station');
const StationReport = require('../models/StationReport');
const OpsBroadcast = require('../models/OpsBroadcast');
const Event = require('../models/Event');
const EventAccount = require('../models/EventAccount');
const User = require('../models/User');
const transaction = require('./transaction');
const { raceOpsContext } = require('./raceOpsPolicy');
const { parseFinishResult, resultStatusOf } = require('../lib/finishResult');
const { validReportOccurredAt } = require('../lib/raceOpsFields');
const fields = require('../lib/timingFields');
const { assert } = require('../lib/errors');
const { TRIAGE, PROBLEMS, OUTCOMES } = require('../../lib/staffMedical.cjs');
const eligible = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'];
const live = () => ({ purgeAt: { $gt: new Date() } });
const hash = payload => createHash('sha256').update(JSON.stringify(payload)).digest('hex');
function occurredAt(value) {
  assert(value === undefined || validReportOccurredAt(value), 400, 'Giờ bấm phải là ISO trong 72 giờ qua, không vượt giờ server quá hai phút.', 'MEDICAL_INVALID');
  return value ?? null;
}
function text(value, max, required = false) {
  assert(value === undefined || typeof value === 'string', 400, 'Nội dung y tế phải là chữ.', 'MEDICAL_INVALID');
  const result = (value || '').trim();
  assert(result.length <= max && (!required || result), 400, 'Nhập đầy đủ nội dung y tế trong giới hạn cho phép.', 'MEDICAL_INVALID');
  return result;
}
async function context(req, action, session) {
  assert(req.userId, 403, 'Y tế và Chủ giải phải dùng tài khoản cá nhân.', 'MEDICAL_PERSONAL_LOGIN');
  return raceOpsContext(req, action, session);
}
async function retention(eventId, session, lock = false) {
  // Chỉ khóa cấu hình y tế khi ghi, không tranh document Event với những trạm khác.
  const policy = lock ? await MedicalRetention.findOneAndUpdate({ eventId }, { $setOnInsert: { days: 90 }, $inc: { revision: 1 } }, { upsert: true, new: true, session })
    : await MedicalRetention.findOne({ eventId }).session(session).lean();
  const event = await Event.findById(eventId).select('dateInfo.raceDate').session(session).lean();
  const days = policy?.days ?? 90, purgeAt = new Date(+new Date(event.dateInfo.raceDate) + days * 86400000);
  return { days, purgeAt };
}
async function stationFor(req, actor, session) {
  const stationId = actor.accountType === 'MEDICAL' ? actor.assignment?.stationId : req.body.stationId;
  assert(stationId, 400, 'Chọn trạm y tế để ghi đúng vị trí.', 'MEDICAL_STATION_REQUIRED');
  fields.objectId(String(stationId), 'Mã trạm');
  if (req.body.stationId !== undefined) assert(String(stationId) === req.body.stationId, 400, 'Trạm không khớp phân công.');
  const station = await Station.findOne({ _id: stationId, eventId: req.params.eventId, kind: 'MEDICAL' }).session(session).lean();
  assert(station, 400, 'Trạm y tế không thuộc giải hoặc phân công hiện tại.', 'MEDICAL_STATION_REQUIRED');
  return station;
}
function receipt(row) {
  return { receipt: { clientId: row.clientId, action: row.action, caseId: row.caseId ? String(row.caseId) : null } };
}
async function command(req, action, target, payload, work) {
  const permission = action === 'CLOSE' ? 'MEDICAL_CLOSE' : 'MEDICAL_CREATE';
  const { actor } = await context(req, permission);
  const eventId = req.params.eventId, clientId = fields.clientId(req.body.clientId);
  const requestHash = hash(payload);
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction(async session => {
        await context(req, permission, session);
        const { purgeAt } = await retention(eventId, session, true);
        assert(+purgeAt > Date.now(), 409, 'Đã hết hạn lưu ca y tế.', 'MEDICAL_EXPIRED');
        const previous = await MedicalCommand.findOne({ eventId, clientId, ...live() }).select('+requestHash').session(session).lean();
        if (previous) {
          assert(String(previous.accountId) === String(actor._id) && previous.action === action && previous.target === target && previous.requestHash === requestHash,
            409, 'Mã gửi lại đã dùng cho nội dung hoặc tài khoản khác.', 'MEDICAL_CLIENT_ID_CONFLICT');
          return { status: 200, body: receipt(previous) };
        }
        const result = await work({ actor, session, purgeAt });
        const [saved] = await MedicalCommand.create([{ eventId, clientId, accountId: actor._id, action, target, requestHash, ...result, purgeAt }], { session });
        return { status: action === 'CLOSE' ? 200 : 201, body: receipt(saved) };
      });
    } catch (error) {
      if (error.code !== 11000 || attempt >= 4) throw error;
    }
  }
}
async function alert({ eventId, actor, station, session, broadcast = false, tappedAt = new Date() }) {
  const location = station.name + ' · km ' + station.km;
  const { purgeAt } = await retention(eventId, session);
  // Kênh chung chỉ mang yêu cầu hỗ trợ và vị trí; không mang BIB, mã ca, triage hay chẩn đoán.
  await StationReport.create([{ eventId, accountId: actor._id, role: 'MEDICAL', stationId: station._id, kind: 'URGENT', severity: 'HIGH',
    payload: { reason: 'Cần xe cứu thương', needsMedical: true, location }, occurredAt: tappedAt, clientId: randomUUID(), purgeAt }], { session });
  if (broadcast) {
    const message = 'Cần hỗ trợ khẩn tại ' + location;
    await OpsBroadcast.create([{ eventId, audience: 'ALL', message, createdBy: actor._id, clientId: randomUUID(),
      requestHash: createHash('sha256').update(message).digest('hex') }], { session });
  }
}
async function openCase(req) {
  const body = req.body;
  const payload = { bibNumber: text(body.bibNumber, 30).toUpperCase(), unknownDescription: text(body.unknownDescription, 500),
    triage: body.triage, problem: body.problem, issue: text(body.issue, 2000), treatment: text(body.treatment, 2000), stationId: body.stationId ?? null,
    alertClientId: body.alertClientId ? fields.clientId(body.alertClientId) : null, occurredAt: occurredAt(body.occurredAt) };
  assert(typeof payload.triage === 'string' && typeof payload.problem === 'string' && Object.hasOwn(TRIAGE, payload.triage) && Object.hasOwn(PROBLEMS, payload.problem), 400, 'Chọn phân loại Xanh / Vàng / Đỏ và vấn đề hợp lệ.', 'MEDICAL_INVALID');
  assert(payload.bibNumber || payload.unknownDescription, 400, 'Chưa rõ BIB thì cần mô tả để nhận ra người chạy.', 'MEDICAL_INVALID');
  return command(req, 'CREATE', 'NEW', payload, async ({ actor, session, purgeAt }) => {
    const station = await stationFor(req, actor, session);
    const reg = payload.bibNumber ? await Registration.findOne({ eventId: req.params.eventId, bibNumber: payload.bibNumber, status: { $in: eligible } }).select('_id').session(session).lean() : null;
    assert(!payload.bibNumber || reg, 404, 'Không tìm thấy BIB còn hiệu lực trong giải.', 'BIB_NOT_FOUND');
    const { alertClientId, occurredAt: tappedAt, ...caseFields } = payload;
    const [saved] = await MedicalCase.create([{ ...caseFields, eventId: req.params.eventId, stationId: station._id, registrationId: reg?._id || null,
      openedAt: new Date(tappedAt || Date.now()), userId: req.userId, accountId: actor._id, purgeAt }], { session });
    await MedicalStats.updateOne({ eventId: req.params.eventId, triage: payload.triage, problem: payload.problem }, { $inc: { count: 1 } }, { upsert: true, session });
    if (payload.problem === 'CARDIAC_ARREST') {
      const priorAlert = alertClientId && await MedicalCommand.findOne({ eventId: req.params.eventId, clientId: alertClientId, accountId: actor._id,
        action: 'AMBULANCE', stationId: station._id, notifyAll: true, ...live() }).session(session).lean();
      if (!priorAlert) {
        await alert({ eventId: req.params.eventId, actor, station, session, broadcast: true, tappedAt: saved.openedAt });
      }
    }
    return { caseId: saved._id, stationId: station._id };
  });
}
async function closeCase(req) {
  const id = fields.objectId(req.params.caseId, 'Mã ca');
  const payload = { outcome: req.body.outcome, treatment: text(req.body.treatment, 2000, true), hospitalName: text(req.body.hospitalName, 200), occurredAt: occurredAt(req.body.occurredAt) };
  assert(Object.hasOwn(OUTCOMES, payload.outcome || ''), 400, 'Chọn kết luận hợp lệ.', 'MEDICAL_INVALID');
  assert(payload.outcome !== 'HOSPITAL' || payload.hospitalName, 400, 'Chuyển viện cần ghi tên bệnh viện.', 'MEDICAL_HOSPITAL_REQUIRED');
  return command(req, 'CLOSE', id, payload, async ({ session }) => {
    const current = await MedicalCase.findOne({ _id: id, eventId: req.params.eventId, ...live() }).session(session).lean();
    assert(current, 404, 'Không tìm thấy ca y tế còn hạn trong giải.', 'MEDICAL_NOT_FOUND');
    assert(current.status === 'OPEN', 409, 'Ca đã được đóng. Hãy tải lại trước khi xử lý.', 'MEDICAL_CLOSED');
    if (payload.outcome !== 'CONTINUE' && current.registrationId) {
      const reg = await Registration.findOne({ _id: current.registrationId, eventId: req.params.eventId }).select('+finishRevision +finishLogId').session(session).lean();
      assert(reg && eligible.includes(reg.status), 409, 'Vé đã đổi trạng thái. Hãy kiểm tra lại.', 'RESULT_CHANGED');
      assert(!reg.finishResult?.status && !resultStatusOf(reg.finishResult) || reg.finishResult?.status === 'DNF', 409, 'Người chạy đã có kết quả khác. Không ghi đè từ ca y tế.', 'RESULT_CHANGED');
      if (reg.finishResult?.status !== 'DNF') {
        const changed = await Registration.updateOne({ _id: reg._id, finishResult: reg.finishResult ?? null, finishLogId: reg.finishLogId ?? null,
          finishRevision: reg.finishRevision === undefined ? { $exists: false } : reg.finishRevision },
        { $set: { finishResult: parseFinishResult({ status: 'DNF' }).value, finishLogId: null }, $inc: { finishRevision: 1 } }, { session, runValidators: true });
        assert(changed.modifiedCount === 1, 409, 'Kết quả vừa đổi ở máy khác. Hãy tải lại.', 'RESULT_CHANGED');
      }
    }
    const { occurredAt: tappedAt, ...conclusion } = payload;
    const changed = await MedicalCase.updateOne({ _id: id, eventId: req.params.eventId, status: 'OPEN', ...live() },
      { $set: { ...conclusion, status: 'CLOSED', closedBy: req.userId, closedAt: new Date(tappedAt || Date.now()) } }, { session, runValidators: true });
    assert(changed.modifiedCount === 1, 409, 'Ca vừa được đóng ở máy khác.', 'MEDICAL_CLOSED');
    return { caseId: current._id, stationId: current.stationId };
  });
}
async function ambulance(req) {
  assert(req.body.notifyAll === undefined || typeof req.body.notifyAll === 'boolean', 400, 'Lựa chọn báo mọi trạm không hợp lệ.');
  const notifyAll = req.body.notifyAll === true;
  const tappedAt = occurredAt(req.body.occurredAt);
  return command(req, 'AMBULANCE', 'STATION', { stationId: req.body.stationId ?? null, notifyAll, occurredAt: tappedAt }, async ({ actor, session }) => {
    const station = await stationFor(req, actor, session);
    await alert({ eventId: req.params.eventId, actor, station, session, broadcast: notifyAll, tappedAt: new Date(tappedAt || Date.now()) });
    return { caseId: null, stationId: station._id, notifyAll };
  });
}
async function audit(req, actor, action, rows, session, purgeAt) {
  if (!rows.length) return;
  await MedicalAccessLog.insertMany(rows.map(row => ({ eventId: req.params.eventId, userId: req.userId, accountId: actor._id, action,
    caseId: row._id || null, registrationId: row.registrationId || null, purgeAt })), { session });
}
async function readCases(req, single = false) {
  return transaction(async session => {
    const { actor } = await context(req, 'MEDICAL_READ', session), { purgeAt } = await retention(req.params.eventId, session, true);
    const filter = { eventId: req.params.eventId, ...live() };
    if (single) filter._id = fields.objectId(req.params.caseId, 'Mã ca');
    else {
      if (req.query.afterId) filter._id = { $gt: fields.objectId(req.query.afterId, 'Mã trang') };
      const status = req.query.status || 'OPEN';
      assert(['OPEN', 'CLOSED'].includes(status), 400, 'Trạng thái ca không hợp lệ.'); filter.status = status;
    }
    const found = await MedicalCase.find(filter).sort({ _id: 1 }).limit(single ? 1 : 51).session(session).lean();
    if (single) assert(found.length, 404, 'Không tìm thấy ca y tế còn hạn trong giải.', 'MEDICAL_NOT_FOUND');
    const rows = found.slice(0, 50);
    await audit(req, actor, single ? 'READ' : 'LIST', rows, session, purgeAt);
    const presented = [];
    for (const row of rows) {
      const reg = row.registrationId && await Registration.findOne({ _id: row.registrationId, eventId: req.params.eventId, bibNumber: row.bibNumber, status: { $in: eligible } })
        .select('runnerProfile.emergencyContact runnerProfile.emergencyPhone').session(session).lean();
      presented.push({ ...row, emergencyContact: reg?.runnerProfile?.emergencyContact || '', emergencyPhone: reg?.runnerProfile?.emergencyPhone || '' });
    }
    return single ? { case: presented[0] } : { cases: presented, hasMore: found.length > 50, nextId: found.length > 50 ? String(rows.at(-1)._id) : null };
  });
}
async function runnerContact(req) {
  const bibNumber = text(req.query.bibNumber, 30, true).toUpperCase();
  return transaction(async session => {
    const { actor } = await context(req, 'MEDICAL_CREATE', session), { purgeAt } = await retention(req.params.eventId, session, true);
    assert(+purgeAt > Date.now(), 409, 'Đã hết hạn lưu ca y tế.', 'MEDICAL_EXPIRED');
    const reg = await Registration.findOne({ eventId: req.params.eventId, bibNumber, status: { $in: eligible } })
      .select('bibNumber runnerProfile.emergencyContact runnerProfile.emergencyPhone').session(session).lean();
    assert(reg, 404, 'Không tìm thấy BIB còn hiệu lực trong giải.', 'BIB_NOT_FOUND');
    await audit(req, actor, 'CONTACT', [{ registrationId: reg._id }], session, purgeAt);
    return { runner: { registrationId: String(reg._id), bibNumber: reg.bibNumber, emergencyContact: reg.runnerProfile?.emergencyContact || '', emergencyPhone: reg.runnerProfile?.emergencyPhone || '' } };
  });
}
async function accessLog(req) {
  return transaction(async session => {
    const { actor } = await context(req, 'MEDICAL_READ', session), { purgeAt } = await retention(req.params.eventId, session, true);
    const filter = { eventId: req.params.eventId, ...live() };
    if (req.query.beforeId) filter._id = { $lt: fields.objectId(req.query.beforeId, 'Mã trang') };
    const entries = await MedicalAccessLog.find(filter).sort({ _id: -1 }).limit(51).session(session).lean();
    const accounts = await EventAccount.find({ eventId: req.params.eventId, _id: { $in: entries.map(row => row.accountId) } }).select('employeeName').session(session).lean();
    const users = await User.find({ _id: { $in: entries.map(row => row.userId) } }).select('fullName').session(session).lean();
    const employeeNames = new Map(accounts.map(row => [String(row._id), row.employeeName])), fullNames = new Map(users.map(row => [String(row._id), row.fullName]));
    await audit(req, actor, 'AUDIT', [{}], session, purgeAt);
    return { entries: entries.slice(0, 50).map(row => ({ ...row, readerName: employeeNames.get(String(row.accountId)) || fullNames.get(String(row.userId)) || 'Tài khoản đã ngừng sử dụng' })), hasMore: entries.length > 50, nextId: entries.length > 50 ? String(entries[49]._id) : null };
  });
}
async function stats(req) {
  await context(req, 'MEDICAL_READ');
  return { stats: await MedicalStats.find({ eventId: req.params.eventId }).select('-_id -eventId').lean() };
}
async function getRetention(req) {
  await context(req, 'MEDICAL_READ');
  const { days, purgeAt } = await retention(req.params.eventId, null);
  return { days, purgeAt };
}
async function setRetention(req) {
  assert(Number.isInteger(req.body.days) && req.body.days >= 30 && req.body.days <= 180, 400, 'Thời hạn phải là số nguyên từ 30 đến 180 ngày.', 'MEDICAL_RETENTION_INVALID');
  return transaction(async session => {
    await context(req, 'MEDICAL_POLICY', session);
    await retention(req.params.eventId, session, true);
    await MedicalRetention.updateOne({ eventId: req.params.eventId }, { $set: { days: req.body.days } }, { session });
    const { days, purgeAt } = await retention(req.params.eventId, session);
    for (const Model of [MedicalCase, MedicalAccessLog, MedicalCommand]) await Model.updateMany({ eventId: req.params.eventId }, { $set: { purgeAt } }, { session });
    await StationReport.updateMany({ eventId: req.params.eventId, purgeAt: { $exists: true } }, { $set: { purgeAt } }, { session });
    return { days, purgeAt };
  });
}
module.exports = { openCase, closeCase, ambulance, readCases, runnerContact, accessLog, stats, getRetention, setRetention, retention };
