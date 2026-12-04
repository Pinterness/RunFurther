const mongoose = require('mongoose');
const Station = require('../models/Station');
const StationReport = require('../models/StationReport');
const Registration = require('../models/Registration');
const EventCategory = require('../models/EventCategory');
const CheckpointPass = require('../models/CheckpointPass');
const { assert } = require('../lib/errors');
const { queryKeys } = require('../lib/timingFields');
const { RESULT_TIME } = require('../lib/finishResult');
const { raceOpsContext } = require('../services/raceOpsPolicy');
const { raceOpsFeed } = require('../services/raceOpsFeed');

async function waterStatus(req, res, next) {
  try {
    const { actor } = await raceOpsContext(req, 'WATER_READ'); queryKeys(req.query);
    const eventId = new mongoose.Types.ObjectId(req.params.eventId);
    const own = actor.accountType === 'WATER_STATION';
    assert(!own || actor.assignment?.stationId, 409, 'Phân công chưa có trạm.', 'STATION_REQUIRED');
    const stations = await Station.find({ eventId, kind: 'WATER_STATION', ...(own ? { _id: actor.assignment.stationId } : {}) }).sort({ km: 1, _id: 1 }).lean();
    assert(!own || stations.length, 409, 'Trạm không khớp phân công.', 'STATION_REQUIRED');
    const reports = await StationReport.aggregate([
      { $match: { eventId, stationId: { $in: stations.map(row => row._id) }, kind: 'SUPPLY' } },
      { $set: { at: { $ifNull: ['$occurredAt', '$createdAt'] } } }, { $sort: { at: -1, _id: -1 } },
      { $group: { _id: { station: '$stationId', item: '$payload.item' }, latest: { $first: '$$ROOT' } } },
    ]);
    const checkpoints = await Station.find({ eventId, kind: 'CHECKPOINT' }).select('_id km').lean();
    const categories = await EventCategory.find({ eventId }).select('_id distance').lean();
    const passes = await CheckpointPass.aggregate([
      { $match: { eventId, stationId: { $in: checkpoints.map(row => row._id) } } },
      { $group: { _id: '$registrationId', stationIds: { $addToSet: '$stationId' } } },
    ]);
    const kmByStation = new Map(checkpoints.map(row => [String(row._id), row.km]));
    const farthest = passes.map(row => ({ registrationId: row._id, km: Math.max(...row.stationIds.map(id => kmByStation.get(String(id)))) }));
    const result = [];
    for (const station of stations) {
      const passed = farthest.filter(row => row.km > station.km).map(row => row.registrationId);
      const remainingEstimate = await Registration.countDocuments({ eventId, categoryId: { $in: categories.filter(row => row.distance >= station.km).map(row => row._id) }, _id: { $nin: passed }, status: { $in: ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'] },
        $or: [{ 'logistics.hasCheckedIn': true }, { status: 'CHECKED_IN' }], 'finishResult.status': { $nin: ['DNF', 'DNS', 'DQ', 'FINISHED'] },
        'finishResult.chipTime': { $not: { $regex: RESULT_TIME } }, 'finishResult.gunTime': { $not: { $regex: RESULT_TIME } } });
      const supplies = Object.fromEntries(reports.filter(row => String(row._id.station) === String(station._id)).map(({ latest }) => [latest.payload.item, { level: latest.payload.level, occurredAt: latest.at, reportId: latest._id }]));
      result.push({ _id: station._id, name: station.name, km: station.km, supplies, remainingEstimate });
    }
    res.set('Cache-Control', 'no-store').json({ stations: result, estimated: true, asOf: new Date() });
  } catch (error) { next(error); }
}
async function healthAlerts(req, res, next) {
  try {
    const { actor } = await raceOpsContext(req, 'HEALTH_READ');
    assert(req.userId && actor.userId && String(req.userId) === String(actor.userId), 403, 'Y tế phải dùng tài khoản cá nhân.');
    const { rows: reports, ...cursor } = await raceOpsFeed(StationReport, { eventId: req.params.eventId, kind: 'URGENT', 'payload.needsMedical': true }, req.query);
    const stations = await Station.find({ eventId: req.params.eventId, _id: { $in: reports.map(row => row.stationId) } }).select('name km').lean();
    const names = new Map(stations.map(row => [String(row._id), row]));
    res.set('Cache-Control', 'no-store').json({ reports: reports.map(row => ({ ...row, stationName: names.get(String(row.stationId))?.name || null, stationKm: names.get(String(row.stationId))?.km ?? null })), ...cursor });
  } catch (error) { next(error); }
}
module.exports = { waterStatus, healthAlerts };
