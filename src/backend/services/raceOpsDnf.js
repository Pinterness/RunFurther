const { isDeepStrictEqual } = require('node:util');
const StationReport = require('../models/StationReport');
const Registration = require('../models/Registration');
const RaceOpsCommand = require('../models/RaceOpsCommand');
const { assert } = require('../lib/errors');
const fields = require('../lib/timingFields');
const { parseFinishResult, resultStatusOf } = require('../lib/finishResult');
const { raceOpsContext } = require('./raceOpsPolicy');
const { timingCommand } = require('./timingCommands');

const privateFields = '+finishRevision +finishLogId';
const eligible = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'];
function sameRunner(registrationId, bibNumber) {
  return { $and: [
    { $or: [{ registrationId }, ...(bibNumber ? [{ bibNumber }] : [])] },
    { $or: [{ registrationId: null }, { registrationId }] },
    { $or: [{ bibNumber: null }, { bibNumber: '' }, ...(bibNumber ? [{ bibNumber }] : [])] },
  ] };
}
async function confirmDnf(req) {
  const { actor } = await raceOpsContext(req, 'DNF_CONFIRM');
  const eventId = req.params.eventId, reportId = fields.objectId(req.params.reportId, 'Mã báo cáo'), clientId = fields.clientId(req.body.clientId);
  let initial = null;
  return timingCommand({ Model: RaceOpsCommand, eventId, accountId: actor._id, clientId, action: 'CONFIRM_DNF', target: reportId, payload: { reportId } }, async session => {
    await raceOpsContext(req, 'DNF_CONFIRM', session);
    const report = await StationReport.findOne({ _id: reportId, eventId }).session(session).lean();
    assert(report, 404, 'Không tìm thấy báo cáo trong giải này.', 'REPORT_NOT_FOUND');
    assert(report.kind === 'DNF_PENDING' && ['OPEN', 'ACKNOWLEDGED'].includes(report.status), 409, 'Báo cáo không còn là DNF đang chờ duyệt.', 'DNF_REPORT_INVALID');
    const bibNumber = report.bibNumber?.trim().toUpperCase();
    const reg = (report.registrationId || bibNumber) && await Registration.findOne({ eventId,
      ...(report.registrationId ? { _id: report.registrationId } : {}), ...(bibNumber ? { bibNumber } : {}),
    }).select(privateFields).session(session).lean();
    assert(reg, 404, 'BIB và vé trong báo cáo không khớp người chạy của giải.', 'BIB_NOT_FOUND');
    assert(resultStatusOf(reg.finishResult) !== 'FINISHED' && reg.finishResult?.status !== 'FINISHED', 409, 'Người chạy đã có kết quả về đích.', 'FINISH_EXISTS');
    const state = { result: reg.finishResult ?? null, revision: reg.finishRevision ?? 0, logId: String(reg.finishLogId ?? ''), status: reg.status };
    // Transaction thử lại vẫn phải tôn trọng kết quả vừa đổi ở máy khác, kể cả khi kết quả được xóa về null.
    if (initial) assert(isDeepStrictEqual(initial, state), 409, 'Kết quả đã đổi trong khi duyệt DNF. Hãy tải lại.', 'RESULT_CHANGED');
    else initial = state;
    assert(eligible.includes(reg.status) && !reg.finishResult?.status && !resultStatusOf(reg.finishResult) && !reg.finishLogId,
      409, 'Vé hoặc kết quả đã thay đổi, không xác nhận DNF được.', 'RESULT_CHANGED');
    const finishResult = parseFinishResult({ status: 'DNF' }).value;
    const changed = await Registration.findOneAndUpdate({ _id: reg._id, eventId, status: reg.status, finishResult: reg.finishResult ?? null,
      finishLogId: reg.finishLogId ?? null, finishRevision: reg.finishRevision === undefined ? { $exists: false } : reg.finishRevision },
    { $set: { finishResult, finishLogId: null }, $inc: { finishRevision: 1 } }, { new: true, session, runValidators: true });
    assert(changed, 409, 'Kết quả vừa được đổi ở máy khác. Hãy tải lại.', 'RESULT_CHANGED');
    const confirmedAt = new Date();
    const closed = await StationReport.updateMany({ eventId, kind: 'DNF_PENDING', status: { $in: ['OPEN', 'ACKNOWLEDGED'] }, ...sameRunner(reg._id, reg.bibNumber) },
      { $set: { status: 'CLOSED', closedAt: confirmedAt, closedBy: actor._id } }, { session });
    assert(closed.matchedCount > 0, 409, 'Báo cáo DNF vừa được đóng ở máy khác.', 'DNF_REPORT_INVALID');
    return { status: 200, body: { confirmation: { reportId, registrationId: String(reg._id), confirmedBy: String(actor._id), confirmedAt, clientId }, reportStatus: 'CLOSED', finishResult } };
  });
}
module.exports = { confirmDnf };
