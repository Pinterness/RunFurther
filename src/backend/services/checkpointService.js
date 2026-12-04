const Station = require('../models/Station');
const CheckpointPass = require('../models/CheckpointPass');
const Registration = require('../models/Registration');
const EventCategory = require('../models/EventCategory');
const StartGun = require('../models/StartGun');
const RaceOpsCommand = require('../models/RaceOpsCommand');
const { assert } = require('../lib/errors');
const fields = require('../lib/timingFields');
const { resultStatusOf, parseFinishResult, finishedResultFilter } = require('../lib/finishResult');
const { raceOpsContext } = require('./raceOpsPolicy');
const { timingCommand } = require('./timingCommands');
const transaction = require('./transaction');

const eligible = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'];
function bodyKeys(body, allowed) { fields.invalid(Object.keys(body || {}).every(key => allowed.includes(key)), 'Dữ liệu trạm kiểm soát không hợp lệ.'); }
async function ownStation(req, session = null, stationId = null) {
  const context = await raceOpsContext(req, 'CHECKPOINT_PASS', session);
  if (stationId) {
    const day = value => value && new Date(+new Date(value) + 7 * 3600000).toISOString().slice(0, 10);
    const raceDay = day(context.event.dateInfo?.raceDate);
    const assigned = String(context.actor.assignment?.stationId) === stationId || raceDay && context.actor.checkpointHistory.some(row =>
      String(row.stationId) === stationId && day(row.assignedAt) <= raceDay && day(row.endedAt) >= raceDay);
    assert(assigned, 409, 'Bạn chưa được phân công trạm này trong ngày đua. Lượt qua vẫn giữ nguyên trạm lúc bấm.', 'CHECKPOINT_STATION_NOT_ASSIGNED');
  }
  const target = stationId || context.actor.assignment?.stationId;
  const station = target && await Station.findOne({ _id: target, eventId: req.params.eventId, kind: 'CHECKPOINT' }).session(session).lean();
  assert(station, 409, 'Phân công chưa có trạm kiểm soát hợp lệ.', 'STATION_REQUIRED');
  return { ...context, station };
}
async function savePass(req) {
  bodyKeys(req.body, ['clientId', 'bibNumber', 'passedAt', 'stationId']);
  const stationId = fields.objectId(req.body.stationId, 'Mã trạm lúc bấm');
  const { actor, station } = await ownStation(req, null, stationId);
  const clientId = fields.clientId(req.body.clientId), passedAt = fields.utcDate(req.body.passedAt);
  fields.invalid(typeof req.body.bibNumber === 'string' && req.body.bibNumber.trim().length > 0 && req.body.bibNumber.trim().length <= 30, 'Nhập BIB, tối đa 30 ký tự.');
  const bibNumber = req.body.bibNumber.trim().toUpperCase(), eventId = req.params.eventId;
  for (let attempt = 0; ; attempt++) {
    try {
      return await timingCommand({ Model: RaceOpsCommand, eventId, accountId: actor._id, clientId, action: 'CHECKPOINT_PASS', target: String(station._id), payload: { bibNumber, passedAt } }, async session => {
        const current = await ownStation(req, session, stationId);
        assert(String(current.station._id) === String(station._id), 409, 'Phân công trạm đã đổi. Hãy tải lại.', 'STATION_CHANGED');
        fields.assertClock(passedAt);
        const reg = await Registration.findOne({ eventId, bibNumber }).session(session).lean();
        assert(reg, 404, 'Không tìm thấy BIB trong giải này.', 'BIB_NOT_FOUND');
        const previous = await CheckpointPass.findOne({ registrationId: reg._id, stationId: station._id, eventId }).session(session).lean();
        if (previous) return { status: 200, body: { pass: previous, duplicate: true } };
        const category = await EventCategory.findOne({ _id: reg.categoryId, eventId }).session(session).lean();
        assert(eligible.includes(reg.status) && !['DNF', 'DNS', 'DQ'].includes(resultStatusOf(reg.finishResult)), 409, 'Vé hoặc kết quả không cho phép ghi qua trạm.', 'RESULT_CHANGED');
        assert(category && category.distance >= station.km, 409, 'Cự ly này không đi tới km của trạm.', 'CHECKPOINT_CATEGORY_INVALID');
        const guns = await StartGun.find({ eventId, categoryId: reg.categoryId }).session(session).lean();
        const gun = gunFor(guns, reg.categoryId, reg.logistics?.wave?.trim() || '');
        assert(!gun || Date.parse(passedAt) >= +gun.startedAt, 400, 'Giờ qua trạm phải từ giờ súng của đúng đợt người chạy.', 'CHECKPOINT_BEFORE_START');
        const minutes = station.checkpointCutoffs?.find(row => String(row.categoryId) === String(reg.categoryId))?.minutesAfterGun;
        const cutoffAt = gun && minutes != null ? new Date(+gun.startedAt + minutes * 60000) : null;
        const pass = (await CheckpointPass.create([{ eventId, registrationId: reg._id, stationId: station._id, passedAt, accountId: actor._id,
          cutoffAt, late: !!cutoffAt && Date.parse(passedAt) > +cutoffAt }], { session }))[0];
        return { status: 201, body: { pass, duplicate: false } };
      });
    } catch (error) {
      // Unique của lượt qua có thể thắng ở máy khác sau lần đọc; đọc lại trong transaction mới để trả giờ gốc.
      if (error.code !== 11000 || !error.keyPattern?.registrationId || attempt >= 4) throw error;
    }
  }
}
async function setCutoffs(req) {
  await raceOpsContext(req, 'CHECKPOINT_CONFIG');
  bodyKeys(req.body, ['cutoffs']);
  const stationId = fields.objectId(req.params.stationId, 'Mã trạm'), cutoffs = req.body.cutoffs;
  fields.invalid(Array.isArray(cutoffs) && cutoffs.length <= 100, 'Danh sách giờ khống chế tối đa 100 cự ly.');
  const seen = new Set(), normalized = cutoffs.map(row => {
    fields.invalid(row && typeof row === 'object' && !Array.isArray(row), 'Giờ khống chế không hợp lệ.');
    bodyKeys(row, ['categoryId', 'minutesAfterGun']);
    const categoryId = fields.objectId(row.categoryId, 'Mã cự ly');
    fields.invalid(!seen.has(categoryId), 'Mỗi cự ly chỉ có một giờ khống chế tại trạm.'); seen.add(categoryId);
    fields.invalid(typeof row.minutesAfterGun === 'number' && Number.isFinite(row.minutesAfterGun) && row.minutesAfterGun >= 0, 'Số phút sau giờ súng phải là số không âm.');
    return { categoryId, minutesAfterGun: row.minutesAfterGun };
  });
  return transaction(async session => {
    await raceOpsContext(req, 'CHECKPOINT_CONFIG', session);
    const station = await Station.findOne({ _id: stationId, eventId: req.params.eventId }).session(session);
    assert(station, 404, 'Không tìm thấy trạm trong giải.', 'STATION_NOT_FOUND');
    fields.invalid(station.kind === 'CHECKPOINT', 'Chỉ trạm kiểm soát có giờ khống chế.');
    const count = await EventCategory.countDocuments({ eventId: req.params.eventId, _id: { $in: normalized.map(row => row.categoryId) }, distance: { $gte: station.km } }).session(session);
    fields.invalid(count === normalized.length, 'Cự ly phải thuộc giải và đi tới km của trạm.');
    station.checkpointCutoffs = normalized; await station.save({ session });
    return { station };
  });
}
function gunFor(guns, categoryId, wave) {
  return guns.find(row => String(row.categoryId) === String(categoryId) && row.wave === wave)
    || guns.find(row => String(row.categoryId) === String(categoryId) && row.wave === '');
}
async function overview(req) {
  fields.queryKeys(req.query);
  return transaction(async session => {
    const { station } = await ownStation(req, session), eventId = req.params.eventId, asOf = new Date();
    const categories = await EventCategory.find({ eventId, distance: { $gte: station.km } }).sort({ distance: -1, _id: 1 }).session(session).lean();
    const regs = await Registration.find({ eventId, categoryId: { $in: categories.map(row => row._id) }, status: { $in: eligible },
      $or: [{ 'logistics.hasCheckedIn': true }, { status: 'CHECKED_IN' }] }).select('_id categoryId bibNumber logistics.wave finishResult').session(session).lean();
    const passes = await CheckpointPass.find({ eventId, stationId: station._id }).select('registrationId passedAt late cutoffAt').session(session).lean();
    const passed = new Set(passes.map(row => String(row.registrationId)));
    const guns = await StartGun.find({ eventId }).session(session).lean();
    const latePasses = passes.filter(row => row.late).map(row => ({ ...row, bibNumber: regs.find(reg => String(reg._id) === String(row.registrationId))?.bibNumber || null }));
    return { asOf, station, latePasses, categories: categories.map(category => {
      const rows = regs.filter(reg => String(reg.categoryId) === String(category._id) && !['DNF', 'DNS', 'DQ'].includes(resultStatusOf(reg.finishResult)));
      const minutesAfterGun = station.checkpointCutoffs?.find(row => String(row.categoryId) === String(category._id))?.minutesAfterGun ?? null;
      const waves = [...new Set(rows.map(row => row.logistics?.wave?.trim() || ''))].sort().map(wave => {
        const gun = gunFor(guns, category._id, wave), startedAt = gun?.startedAt ?? null;
        const cutoffAt = startedAt && minutesAfterGun != null ? new Date(+new Date(startedAt) + minutesAfterGun * 60000) : null;
        const runners = rows.filter(row => (row.logistics?.wave?.trim() || '') === wave), count = runners.filter(row => passed.has(String(row._id))).length;
        return { wave, startedAt, cutoffAt, overdue: !!cutoffAt && +asOf > +cutoffAt, passed: count, notPassed: runners.length - count };
      });
      const missing = rows.filter(row => !passed.has(String(row._id))).map(reg => {
        const wave = reg.logistics?.wave?.trim() || '', state = waves.find(row => row.wave === wave);
        const resultStatus = resultStatusOf(reg.finishResult);
        return { registrationId: reg._id, bibNumber: reg.bibNumber || null, wave, cutoffAt: state.cutoffAt, overdue: state.overdue,
          resultStatus, canSuggestDnf: state.overdue && !resultStatus };
      });
      return { categoryId: category._id, name: category.name, distance: category.distance, minutesAfterGun, passed: rows.length - missing.length, notPassed: missing.length, waves, missing };
    }) };
  });
}
async function review(req) {
  fields.queryKeys(req.query);
  return transaction(async session => {
    await raceOpsContext(req, 'CHECKPOINT_REVIEW', session);
    const eventId = req.params.eventId, asOf = new Date();
    const stations = await Station.find({ eventId, kind: 'CHECKPOINT' }).sort({ km: 1, _id: 1 }).session(session).lean();
    const categories = await EventCategory.find({ eventId }).select('name distance').sort({ distance: -1, _id: 1 }).session(session).lean();
    const regs = await Registration.find({ eventId, status: { $in: eligible }, ...finishedResultFilter() })
      .select('_id categoryId bibNumber runnerProfile.fullName logistics.wave +finishRevision').session(session).lean();
    const passes = await CheckpointPass.find({ eventId, stationId: { $in: stations.map(row => row._id) } }).select('registrationId stationId').session(session).lean();
    const seen = new Set(passes.map(row => String(row.stationId) + ':' + String(row.registrationId))), suspicions = new Map();
    const result = stations.map(station => {
      const applicable = categories.filter(category => category.distance >= station.km), categoryIds = new Set(applicable.map(row => String(row._id)));
      const finished = regs.filter(reg => categoryIds.has(String(reg.categoryId)));
      // Chỉ đối chiếu trong nhóm FINISHED: lượt qua của người còn chạy không chứng minh trạm đã ghi đủ người về đích.
      const recordedFinished = finished.filter(reg => seen.has(String(station._id) + ':' + String(reg._id))).length;
      const recordingRate = finished.length ? recordedFinished / finished.length : null, flagEnabled = recordingRate !== null && recordingRate >= 0.8;
      if (flagEnabled) for (const reg of finished) {
        if (seen.has(String(station._id) + ':' + String(reg._id))) continue;
        const registrationId = String(reg._id), category = applicable.find(row => String(row._id) === String(reg.categoryId));
        if (!suspicions.has(registrationId)) suspicions.set(registrationId, { registrationId, bibNumber: reg.bibNumber || null,
          fullName: reg.runnerProfile?.fullName || '', categoryId: String(reg.categoryId), categoryName: category.name,
          wave: reg.logistics?.wave?.trim() || '', expectedRevision: reg.finishRevision ?? 0, missingStations: [] });
        suspicions.get(registrationId).missingStations.push({ stationId: String(station._id), name: station.name, km: station.km });
      }
      return { stationId: String(station._id), name: station.name, km: station.km, checkpointCutoffs: station.checkpointCutoffs,
        categories: applicable.map(row => ({ categoryId: String(row._id), name: row.name, distance: row.distance })),
        finished: finished.length, recordedFinished, recordingRate, flagEnabled };
    });
    const late = await CheckpointPass.find({ eventId, late: true }).select('registrationId stationId passedAt cutoffAt')
      .populate('registrationId', 'bibNumber').session(session).lean();
    const latePasses = late.map(row => ({ ...row, registrationId: row.registrationId?._id || null, bibNumber: row.registrationId?.bibNumber || null,
      stationName: stations.find(station => String(station._id) === String(row.stationId))?.name || 'Trạm kiểm soát' }));
    return { asOf, stations: result, suspicions: [...suspicions.values()], latePasses };
  });
}
async function confirmDq(req) {
  const { actor } = await raceOpsContext(req, 'DQ_CONFIRM');
  bodyKeys(req.body, ['clientId', 'expectedRevision', 'reason']);
  const registrationId = fields.objectId(req.params.registrationId, 'Mã vé'), clientId = fields.clientId(req.body.clientId), expectedRevision = req.body.expectedRevision;
  fields.invalid(Number.isInteger(expectedRevision) && expectedRevision >= 0, 'Cần phiên bản kết quả đã xem.');
  fields.invalid(typeof req.body.reason === 'string' && req.body.reason.trim().length > 0 && req.body.reason.trim().length <= 500, 'Nhập lý do truất quyền, tối đa 500 ký tự.');
  const reason = req.body.reason.trim(), eventId = req.params.eventId;
  return timingCommand({ Model: RaceOpsCommand, eventId, accountId: actor._id, clientId, action: 'CONFIRM_DQ', target: registrationId, payload: { expectedRevision, reason } }, async session => {
    await raceOpsContext(req, 'DQ_CONFIRM', session);
    const reg = await Registration.findOne({ _id: registrationId, eventId }).select('+finishRevision +finishLogId').session(session).lean();
    assert(reg, 404, 'Không tìm thấy người chạy trong giải.', 'BIB_NOT_FOUND');
    assert(eligible.includes(reg.status) && resultStatusOf(reg.finishResult) === 'FINISHED' && (reg.finishRevision ?? 0) === expectedRevision,
      409, 'Kết quả đã đổi hoặc người chạy chưa về đích. Hãy tải lại trước khi xác nhận DQ.', 'RESULT_CHANGED');
    const finishResult = parseFinishResult({ status: 'DQ' }).value;
    const changed = await Registration.updateOne({ _id: reg._id, eventId, status: reg.status, finishResult: reg.finishResult,
      finishRevision: reg.finishRevision === undefined ? { $exists: false } : expectedRevision, finishLogId: reg.finishLogId ?? null },
    { $set: { finishResult, finishLogId: null }, $inc: { finishRevision: 1 } }, { session, runValidators: true });
    assert(changed.modifiedCount === 1, 409, 'Kết quả vừa đổi ở máy khác. Hãy tải lại.', 'RESULT_CHANGED');
    return { status: 200, body: { finishResult, confirmation: { registrationId, clientId, confirmedBy: actor._id, confirmedAt: new Date(), reason } } };
  });
}
module.exports = { savePass, setCutoffs, overview, review, confirmDq };
