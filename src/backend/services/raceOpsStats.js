const mongoose = require('mongoose');
const Registration = require('../models/Registration');
const EventCategory = require('../models/EventCategory');
const StartGun = require('../models/StartGun');
const FinishLog = require('../models/FinishLog');
const StationReport = require('../models/StationReport');
const transaction = require('./transaction');
const { RESULT_TIME } = require('../lib/finishResult');
const { queryKeys, invalid } = require('../lib/timingFields');
const { raceOpsContext } = require('./raceOpsPolicy');

const counters = ['checkedIn', 'started', 'finished', 'dnf', 'dq', 'dnfPending'];
const emptyCounts = () => Object.fromEntries(counters.map(key => [key, 0]));
const validTime = field => ({ $regexMatch: { input: { $cond: [{ $eq: [{ $type: field }, 'string'] }, field, ''] }, regex: RESULT_TIME } });
async function stats(req) {
  await raceOpsContext(req, 'STATS_READ'); queryKeys(req.query);
  invalid(!Object.keys(req.body || {}).length, 'Thống kê không nhận body.');
  return transaction(async session => {
    await raceOpsContext(req, 'STATS_READ', session);
    const asOf = new Date(), eventId = new mongoose.Types.ObjectId(req.params.eventId);
    const categories = await EventCategory.find({ eventId }).select('name distance rules.cutOffTimeMinutes').sort({ distance: -1, _id: 1 }).session(session).lean();
    const guns = await StartGun.find({ eventId }).select('categoryId wave').session(session).lean();
    const defaults = guns.filter(gun => gun.wave === '').map(gun => gun.categoryId), exact = guns.map(gun => String(gun.categoryId) + ':' + gun.wave);
    const rows = await Registration.aggregate([
      { $match: { eventId, status: { $in: ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'] } } },
      { $set: { wave: { $trim: { input: { $ifNull: ['$logistics.wave', ''] } } },
        checkedIn: { $or: [{ $eq: ['$logistics.hasCheckedIn', true] }, { $eq: ['$status', 'CHECKED_IN'] }] },
        resultStatus: { $switch: { branches: [
          { case: { $in: ['$finishResult.status', ['DNF', 'DNS', 'DQ']] }, then: '$finishResult.status' },
          { case: { $or: [validTime('$finishResult.chipTime'), validTime('$finishResult.gunTime')] }, then: 'FINISHED' },
        ], default: null } } } },
      { $set: { started: { $and: ['$checkedIn', { $ne: ['$resultStatus', 'DNS'] }, { $or: [
        { $in: ['$categoryId', defaults] }, { $in: [{ $concat: [{ $toString: '$categoryId' }, ':', '$wave'] }, exact] },
      ] }] } } },
      // Ghép trên cả BIB lẫn mã vé, không đếm hai báo cáo của cùng người và không nhận báo cáo gắn sai người.
      { $lookup: { from: StationReport.collection.name, let: { regId: '$_id', bib: { $ifNull: ['$bibNumber', ''] } }, as: 'pending', pipeline: [
        { $match: { eventId, kind: 'DNF_PENDING', status: { $in: ['OPEN', 'ACKNOWLEDGED'] } } },
        { $match: { $expr: { $and: [
          { $or: [{ $eq: ['$registrationId', '$$regId'] }, { $and: [{ $ne: ['$$bib', ''] }, { $eq: ['$bibNumber', '$$bib'] }] }] },
          { $in: [{ $ifNull: ['$registrationId', null] }, [null, '$$regId']] },
          { $in: [{ $ifNull: ['$bibNumber', ''] }, ['', '$$bib']] },
        ] } } }, { $limit: 1 }, { $project: { _id: 1 } },
      ] } },
      { $group: { _id: { categoryId: '$categoryId', wave: '$wave' },
        checkedIn: { $sum: { $cond: ['$checkedIn', 1, 0] } }, started: { $sum: { $cond: ['$started', 1, 0] } },
        finished: { $sum: { $cond: [{ $eq: ['$resultStatus', 'FINISHED'] }, 1, 0] } },
        dnf: { $sum: { $cond: [{ $eq: ['$resultStatus', 'DNF'] }, 1, 0] } },
        dq: { $sum: { $cond: [{ $eq: ['$resultStatus', 'DQ'] }, 1, 0] } },
        dnfPending: { $sum: { $cond: [{ $and: [{ $gt: [{ $size: '$pending' }, 0] }, { $not: [{ $in: ['$resultStatus', ['FINISHED', 'DNF', 'DQ']] }] }] }, 1, 0] } },
      } },
    ]).session(session);
    const result = categories.map(category => {
      const waves = rows.filter(row => String(row._id.categoryId) === String(category._id))
        .map(({ _id, ...counts }) => ({ wave: _id.wave, ...counts }))
        // Còn trên đường là ước tính theo từng đợt, không âm (đợt có người về đích mà chưa bấm súng là dữ liệu lệch);
        // tổng cự ly cộng từ các đợt để luôn khớp với bảng đợt (quyết định Q06).
        .map(wave => ({ ...wave, onCourse: Math.max(0, wave.started - wave.finished - wave.dnf - wave.dq) }))
        .sort((a, b) => a.wave.localeCompare(b.wave, 'vi'));
      const totals = emptyCounts();
      for (const wave of waves) for (const key of counters) totals[key] += wave[key];
      totals.onCourse = waves.reduce((sum, wave) => sum + wave.onCourse, 0);
      return { categoryId: String(category._id), name: category.name, distance: category.distance, cutOffTimeMinutes: category.rules?.cutOffTimeMinutes ?? null, ...totals, waves };
    });
    const unassignedFinishCount = await FinishLog.countDocuments({ eventId, bibNumber: null, registrationId: null, undoneAt: null, supersededBy: null }).session(session);
    return { asOf, estimated: true, label: 'ước tính', startedBasis: 'CHECKED_IN_WITH_START_GUN', categories: result, unassignedFinishCount };
  });
}
module.exports = { stats };
