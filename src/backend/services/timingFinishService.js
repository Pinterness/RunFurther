const { isDeepStrictEqual } = require('node:util');
const FinishLog = require('../models/FinishLog');
const TimingCounter = require('../models/TimingCounter');
const Registration = require('../models/Registration');
const EventCategory = require('../models/EventCategory');
const { assert, httpError } = require('../lib/errors');
const fields = require('../lib/timingFields');
const { parseFinishResult, resultStatusOf } = require('../lib/finishResult');
const { raceOpsContext } = require('./raceOpsPolicy');
const { raceOpsFeed } = require('./raceOpsFeed');
const { timingCommand, plain } = require('./timingCommands');
const { startGunForFinish } = require('./timingService');

const ELIGIBLE = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'];
const privateRegistration = '+finishRevision +finishLogId';
const privateLog = '+previousResult +previousFinishLogId +resultRevision';
function bib(value) {
  fields.invalid(typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= 30, 'BIB phải là chuỗi từ 1 đến 30 ký tự.');
  return value.trim().toUpperCase();
}
function publicLog(log) {
  const value = plain(log);
  for (const key of ['previousResult', 'previousFinishLogId', 'resultRevision', '__v']) delete value[key];
  return value;
}
function publicRegistration(reg) { return reg ? { _id: reg._id, finishResult: reg.finishResult ?? null } : null; }
function snapshot(log, finishResult = null) {
  return plain({ bibNumber: log?.bibNumber ?? null, registrationId: log?.registrationId ?? null, finishResult,
    undoneAt: log?.undoneAt ?? null, undoneBy: log?.undoneBy ?? null, supersededBy: log?.supersededBy ?? null });
}
function history(log, action, clientId, accountId, before, after, reason) {
  log.history.push({ action, clientId, accountId, at: new Date(), before, after, ...(reason ? { reason } : {}) });
}
async function conflict(code, reg, session) {
  const log = reg?.finishLogId ? await FinishLog.findOne({ _id: reg.finishLogId, eventId: reg.eventId }).session(session).lean() : null;
  throw Object.assign(httpError(409, code === 'FINISH_EXISTS' ? 'BIB đã có kết quả. Cần đối chiếu trước khi ghi đè.' : 'Kết quả hoặc lần về đích đã thay đổi. Hãy tải lại.', code),
    { details: { finishLogId: log ? String(log._id) : null, revision: log?.revision ?? null, finishResult: reg?.finishResult ?? null } });
}
async function loadRegistration(eventId, bibNumber, session) {
  const reg = await Registration.findOne({ eventId, bibNumber }).select(privateRegistration).session(session).lean();
  assert(reg, 404, 'Không tìm thấy BIB trong giải này.', 'BIB_NOT_FOUND');
  assert(ELIGIBLE.includes(reg.status), 409, 'Vé không còn hiệu lực để ghi đích.', 'REGISTRATION_INELIGIBLE');
  return reg;
}
function hasResult(reg) { return Boolean(reg.finishLogId || reg.finishResult?.status || resultStatusOf(reg.finishResult)); }
function registrationFilter(reg) {
  return { _id: reg._id, eventId: reg.eventId, status: reg.status, categoryId: reg.categoryId,
    finishResult: reg.finishResult ?? null, finishLogId: reg.finishLogId ?? null,
    finishRevision: reg.finishRevision === undefined ? { $exists: false } : reg.finishRevision };
}
async function writeRegistration(reg, finishResult, finishLogId, session) {
  // So cả nguồn, revision và nội dung cũ: kết quả chip trước P25 cũng không bị hai máy ghi chồng.
  const changed = await Registration.findOneAndUpdate(registrationFilter(reg), { $set: { finishResult, finishLogId }, $inc: { finishRevision: 1 } },
    { session, new: true, runValidators: true }).select(privateRegistration).lean();
  if (!changed) await conflict('FINISH_CHANGED', await Registration.findById(reg._id).select(privateRegistration).session(session).lean(), session);
  return changed;
}
function resultFor(log) {
  const parsed = parseFinishResult({ gunTime: log.gunTime });
  fields.invalid(!parsed.error, parsed.error);
  return { ...parsed.value, gunTimeSec: log.gunTimeSec };
}
function checkScope(reg, categoryId, wave) {
  fields.invalid(String(reg.categoryId) === categoryId && (reg.logistics?.wave?.trim() || '') === wave, 'Cự ly/đợt không khớp BIB.');
}
async function currentLog(req, data, session) {
  const log = await FinishLog.findOne({ _id: data.finishId, eventId: req.params.eventId }).select(privateLog).session(session);
  assert(log, 404, 'Không tìm thấy lần về đích trong giải này.', 'FINISH_NOT_FOUND');
  if (log.revision !== data.expectedRevision || log.undoneAt || log.supersededBy) {
    const reg = log.registrationId ? await Registration.findById(log.registrationId).select(privateRegistration).session(session).lean() : null;
    if (reg) await conflict('FINISH_CHANGED', reg, session);
    throw Object.assign(httpError(409, 'Lần về đích đã thay đổi. Hãy tải lại.', 'FINISH_CHANGED'), { details: { finishLogId: String(log._id), revision: log.revision, finishResult: null } });
  }
  return log;
}
async function restoreRegistration(log, clientId, accountId, session) {
  if (!log.registrationId) return null;
  const eventId = log.eventId;
  let reg = await Registration.findOne({ _id: log.registrationId, eventId }).select(privateRegistration).session(session).lean();
  if (!reg || !ELIGIBLE.includes(reg.status) || String(reg.finishLogId) !== String(log._id) || reg.finishRevision !== log.resultRevision || !isDeepStrictEqual(reg.finishResult, resultFor(log))) await conflict('FINISH_CHANGED', reg, session);
  reg = await writeRegistration(reg, log.previousResult, log.previousFinishLogId, session);
  if (log.previousFinishLogId) {
    const restored = await FinishLog.findOne({ _id: log.previousFinishLogId, eventId, supersededBy: log._id, undoneAt: null }).select(privateLog).session(session);
    assert(restored, 409, 'Kết quả trước đó đã thay đổi.', 'FINISH_CHANGED');
    const oldBefore = snapshot(restored, log.previousResult);
    restored.supersededBy = null; restored.revision += 1; restored.resultRevision = reg.finishRevision;
    history(restored, 'RESTORE', clientId, accountId, oldBefore, snapshot(restored, log.previousResult));
    await restored.save({ session });
  }
  return reg;
}
async function saveFinish(req) {
  const overwrite = req.body.overwrite === undefined ? false : req.body.overwrite;
  fields.invalid(typeof overwrite === 'boolean', 'Ghi đè phải là true hoặc false.');
  const action = overwrite ? 'FINISH_EDIT' : 'FINISH_CREATE';
  const { actor } = await raceOpsContext(req, action), eventId = req.params.eventId;
  const data = { bibNumber: req.body.bibNumber === null ? null : bib(req.body.bibNumber), tappedAt: fields.utcDate(req.body.tappedAt), overwrite };
  if (req.body.categoryId !== undefined) data.categoryId = fields.objectId(req.body.categoryId, 'Mã cự ly');
  if (req.body.wave !== undefined) data.wave = fields.wave(req.body.wave);
  if (data.bibNumber === null) fields.invalid(data.categoryId !== undefined && data.wave !== undefined && !overwrite, 'Chưa rõ BIB phải có cự ly và đợt, không được ghi đè.');
  if (overwrite) {
    fields.invalid(req.body.expectedFinishLogId !== undefined, 'Ghi đè cần mã log đang hiện hành, null nếu kết quả cũ chưa có log.');
    data.expectedFinishLogId = req.body.expectedFinishLogId === null ? null : fields.objectId(req.body.expectedFinishLogId, 'Mã lần về đích');
    fields.invalid(typeof req.body.reason === 'string' && req.body.reason.trim().length >= 1 && req.body.reason.trim().length <= 500, 'Lý do ghi đè phải từ 1 đến 500 ký tự.');
    data.reason = req.body.reason.trim();
  }
  const clientId = fields.clientId(req.body.clientId);
  return timingCommand({ eventId, accountId: actor._id, clientId, action: 'FINISH', target: 'finish', payload: data }, async session => {
    await raceOpsContext(req, action, session); fields.assertClock(data.tappedAt);
    let reg = data.bibNumber ? await loadRegistration(eventId, data.bibNumber, session) : null;
    const categoryId = reg ? String(reg.categoryId) : data.categoryId, wave = reg ? reg.logistics?.wave?.trim() || '' : data.wave;
    if (reg) {
      if (data.categoryId !== undefined) fields.invalid(data.categoryId === categoryId, 'Cự ly không khớp BIB.');
      if (data.wave !== undefined) fields.invalid(data.wave === wave, 'Đợt không khớp BIB.');
      if (!overwrite && hasResult(reg)) await conflict('FINISH_EXISTS', reg, session);
      if (overwrite && (!hasResult(reg) || String(reg.finishLogId ?? '') !== (data.expectedFinishLogId ?? ''))) await conflict('FINISH_CHANGED', reg, session);
    }
    const category = await EventCategory.findOne({ _id: categoryId, eventId }).session(session).lean();
    assert(category, 404, 'Không tìm thấy cự ly trong giải này.', 'CATEGORY_NOT_FOUND');
    const gun = await startGunForFinish(eventId, categoryId, wave, session);
    assert(Date.parse(data.tappedAt) >= +gun.startedAt, 400, 'Giờ về đích không được trước giờ súng.', 'FINISH_BEFORE_START');
    const gunTimeSec = Math.floor((Date.parse(data.tappedAt) - +gun.startedAt) / 1000);
    const gunTime = [Math.floor(gunTimeSec / 3600), String(Math.floor(gunTimeSec / 60) % 60).padStart(2, '0'), String(gunTimeSec % 60).padStart(2, '0')].join(':');
    const counter = await TimingCounter.findOneAndUpdate({ eventId }, { $inc: { seq: 1 } }, { new: true, upsert: true, session });
    const log = new FinishLog({ eventId, clientId, accountId: actor._id, categoryId, wave, startGunId: gun._id, startGunRevision: gun.revision,
      seq: counter.seq, tappedAt: data.tappedAt, receivedAt: new Date(), gunTime, gunTimeSec,
      cutOffExceeded: Number.isFinite(category.rules?.cutOffTimeMinutes) && gunTimeSec > category.rules.cutOffTimeMinutes * 60,
      bibNumber: data.bibNumber, registrationId: reg?._id ?? null, previousResult: reg?.finishResult ?? null, previousFinishLogId: reg?.finishLogId ?? null });
    const before = snapshot(overwrite ? { bibNumber: reg.bibNumber, registrationId: reg._id } : null, reg?.finishResult ?? null);
    if (reg) {
      const oldId = reg.finishLogId;
      reg = await writeRegistration(reg, resultFor(log), log._id, session); log.resultRevision = reg.finishRevision;
      if (oldId) {
        const previous = await FinishLog.findOne({ _id: oldId, eventId, undoneAt: null, supersededBy: null }).session(session);
        assert(previous, 409, 'Log hiện hành đã thay đổi.', 'FINISH_CHANGED');
        const oldBefore = snapshot(previous, log.previousResult);
        previous.supersededBy = log._id; previous.revision += 1;
        history(previous, 'SUPERSEDE', clientId, actor._id, oldBefore, snapshot(previous, log.previousResult), data.reason);
        await previous.save({ session });
      }
    }
    history(log, overwrite ? 'OVERWRITE' : 'FINISH', clientId, actor._id, before, snapshot(log, reg?.finishResult ?? null), data.reason);
    await log.save({ session });
    return { status: 201, body: { finishLog: publicLog(log), registration: publicRegistration(reg) } };
  });
}
async function editFinish(req, undo = false) {
  const { actor } = await raceOpsContext(req, 'FINISH_EDIT'), eventId = req.params.eventId;
  const data = { finishId: fields.objectId(req.params.finishId, 'Mã lần về đích'), expectedRevision: req.body.expectedRevision };
  fields.invalid(Number.isSafeInteger(data.expectedRevision) && data.expectedRevision >= 1, 'Revision phải là số nguyên từ 1.');
  if (!undo) data.bibNumber = bib(req.body.bibNumber);
  const clientId = fields.clientId(req.body.clientId);
  return timingCommand({ eventId, accountId: actor._id, clientId, action: undo ? 'UNDO' : 'ASSIGN_BIB', target: data.finishId, payload: data }, async session => {
    await raceOpsContext(req, 'FINISH_EDIT', session);
    const log = await currentLog(req, data, session);
    const before = snapshot(log, log.registrationId ? resultFor(log) : null);
    let reg = null;
    if (!undo) {
      assert(!log.registrationId && !log.bibNumber, 409, 'Lần về đích đã được gán BIB.', 'FINISH_ALREADY_ASSIGNED');
      reg = await loadRegistration(eventId, data.bibNumber, session); checkScope(reg, String(log.categoryId), log.wave);
      if (hasResult(reg)) await conflict('FINISH_EXISTS', reg, session);
      log.previousResult = reg.finishResult ?? null; log.previousFinishLogId = reg.finishLogId ?? null;
      reg = await writeRegistration(reg, resultFor(log), log._id, session);
      log.bibNumber = data.bibNumber; log.registrationId = reg._id; log.resultRevision = reg.finishRevision;
    } else {
      assert(Date.now() <= +log.receivedAt + 60000, 409, 'Đã quá 60 giây kể từ khi máy chủ nhận lần về đích.', 'UNDO_EXPIRED');
      reg = await restoreRegistration(log, clientId, actor._id, session);
      log.undoneAt = new Date(); log.undoneBy = actor._id;
    }
    log.revision += 1;
    history(log, undo ? 'UNDO' : 'ASSIGN_BIB', clientId, actor._id, before, snapshot(log, reg?.finishResult ?? null));
    await log.save({ session });
    return { status: 200, body: { finishLog: publicLog(log), registration: publicRegistration(reg) } };
  });
}
async function unassignBib(req) {
  const { actor } = await raceOpsContext(req, 'FINISH_EDIT'), eventId = req.params.eventId;
  const data = { finishId: fields.objectId(req.params.finishId, 'Mã lần về đích'), expectedRevision: req.body.expectedRevision };
  fields.invalid(Number.isSafeInteger(data.expectedRevision) && data.expectedRevision >= 1, 'Revision phải là số nguyên từ 1.');
  fields.invalid(typeof req.body.reason === 'string' && req.body.reason.trim().length >= 1 && req.body.reason.trim().length <= 500, 'Lý do gỡ BIB phải từ 1 đến 500 ký tự.');
  data.reason = req.body.reason.trim();
  const clientId = fields.clientId(req.body.clientId);
  return timingCommand({ eventId, accountId: actor._id, clientId, action: 'UNASSIGN_BIB', target: data.finishId, payload: data }, async session => {
    await raceOpsContext(req, 'FINISH_EDIT', session);
    const log = await currentLog(req, data, session);
    assert(log.registrationId && log.bibNumber, 409, 'Lần về đích chưa được gán BIB.', 'FINISH_NOT_ASSIGNED');
    const before = snapshot(log, resultFor(log));
    await restoreRegistration(log, clientId, actor._id, session);
    log.bibNumber = null; log.registrationId = null;
    log.previousResult = null; log.previousFinishLogId = null; log.resultRevision = null;
    log.revision += 1;
    history(log, 'unassign', clientId, actor._id, before, snapshot(log), data.reason);
    await log.save({ session });
    return { status: 200, body: { finishLog: publicLog(log), registration: null } };
  });
}
async function listFinishes(req) {
  await raceOpsContext(req, 'FINISH_READ'); fields.queryKeys(req.query, ['since', 'afterId']);
  const { rows, ...cursor } = await raceOpsFeed(FinishLog, { eventId: req.params.eventId }, req.query);
  return { finishLogs: rows.map(publicLog), ...cursor };
}
module.exports = { saveFinish, editFinish, unassignBib, listFinishes };
