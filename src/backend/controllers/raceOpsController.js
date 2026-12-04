const StationReport = require('../models/StationReport');
const Station = require('../models/Station');
const Registration = require('../models/Registration');
const EventAccount = require('../models/EventAccount');
const User = require('../models/User');
const { assert } = require('../lib/errors');
const { UUID, validReportPayload, validReportOccurredAt } = require('../lib/raceOpsFields');
const { raceOpsContext } = require('../services/raceOpsPolicy');
const { raceOpsFeed } = require('../services/raceOpsFeed');
const { stats } = require('../services/raceOpsStats');
const { confirmDnf } = require('../services/raceOpsDnf');
const { SUPPLIES, LEVELS, supplySeverity } = require('../../lib/staffSupplies.cjs');
const { INCIDENTS } = require('../../lib/staffMarshal.cjs');
const { retention } = require('../services/medicalService');
const transaction = require('../services/transaction');
function objectId(value, name) { assert(typeof value === 'string' && /^[a-f\d]{24}$/i.test(value), 400, name + ' không hợp lệ.', 'RACE_OPS_INVALID'); return value; }
async function presentReports(reports) {
  const values = reports.map(report => report.toObject ? report.toObject() : report);
  const ids = [...new Set(values.flatMap(value => [value.acknowledgedBy, value.closedBy]).filter(Boolean).map(String))];
  const accounts = ids.length ? await EventAccount.find({ eventId: values[0].eventId, _id: { $in: ids } }).select('employeeName userId').lean() : [];
  const userIds = [...new Set(accounts.map(account => account.userId).filter(Boolean).map(String))];
  const users = userIds.length ? await User.find({ _id: { $in: userIds } }).select('fullName').lean() : [];
  const userNames = new Map(users.map(user => [String(user._id), user.fullName]));
  const names = new Map(accounts.map(account => [String(account._id), userNames.get(String(account.userId)) || account.employeeName || null]));
  // Báo cáo trước khi có giờ bấm vẫn phải có mốc để các máy chọn đúng vị trí xe chốt cuối.
  return values.map(value => ({ ...value, occurredAt: value.occurredAt || value.createdAt,
    acknowledgedByName: names.get(String(value.acknowledgedBy)) || null, closedByName: names.get(String(value.closedBy)) || null }));
}
async function presentReport(report) { return (await presentReports([report]))[0]; }
async function createReport(req, res, next) {
  try {
    const { actor } = await raceOpsContext(req, 'REPORT_CREATE');
    const { kind, severity, payload, bibNumber, registrationId } = req.body;
    assert(typeof req.body.clientId === 'string' && UUID.test(req.body.clientId.trim()), 400, 'Mã gửi lại phải là UUID hợp lệ.', 'RACE_OPS_INVALID');
    const clientId = req.body.clientId.trim().toLowerCase();
    // Biên nhận đã lưu phải được xác nhận dù người trực vừa đổi trạm sau lần gửi mất phản hồi.
    const previous = await StationReport.findOne({ eventId: req.params.eventId, clientId }).lean();
    if (previous) {
      assert(String(previous.accountId) === String(actor._id), 409, 'Mã gửi lại đã được dùng bởi tài khoản khác.', 'REPORT_CLIENT_ID_CONFLICT');
      return res.status(200).json({ report: await presentReport(previous) });
    }
    assert(validReportPayload(payload === undefined ? {} : payload), 400, 'Nội dung báo cáo phải là object tối đa 3 tầng, chuỗi tối đa 2000 ký tự và JSON tối đa 4096 byte.', 'RACE_OPS_INVALID');
    if (kind === 'SUPPLY') {
      assert(actor.accountType === 'WATER_STATION', 403, 'Chỉ nhân sự tiếp nước được đổi mức kho.');
      assert(typeof payload?.item === 'string' && typeof payload?.level === 'string' && Object.hasOwn(SUPPLIES, payload.item) && Object.hasOwn(LEVELS, payload.level), 400, 'Món hoặc mức tiếp tế không hợp lệ.', 'RACE_OPS_INVALID');
    }
    if (payload?.needsMedical !== undefined) assert(typeof payload.needsMedical === 'boolean' && kind === 'URGENT', 400, 'Báo cần Y tế phải là báo khẩn.', 'RACE_OPS_INVALID');
    if (payload?.incidentType !== undefined) {
      assert(actor.accountType === 'MARSHAL', 403, 'Chỉ Điều phối được gửi loại sự cố đường chạy.');
      assert(typeof payload.incidentType === 'string' && Object.hasOwn(INCIDENTS, payload.incidentType) && typeof payload.location === 'string' && payload.location.trim().length <= 150,
        400, 'Loại sự cố hoặc vị trí không hợp lệ.', 'RACE_OPS_INVALID');
      assert(payload.incidentType === 'MEDICAL' ? kind === 'URGENT' && payload.needsMedical === true : kind === 'INCIDENT', 400, 'Loại báo cáo không khớp sự cố.', 'RACE_OPS_INVALID');
    }
    const createdAt = new Date();
    assert(req.body.occurredAt === undefined || validReportOccurredAt(req.body.occurredAt, createdAt), 400, 'Giờ báo cáo phải là ISO hợp lệ trong 72 giờ qua, không vượt giờ máy chủ quá hai phút.', 'RACE_OPS_INVALID');
    const occurredAt = req.body.occurredAt === undefined ? createdAt : new Date(req.body.occurredAt);
    assert(actor.assignment?.stationId, 409, 'Phân công chưa có trạm hợp lệ. Liên hệ ban tổ chức.', 'STATION_REQUIRED');
    const station = await Station.findOne({ _id: actor.assignment?.stationId, eventId: req.params.eventId, kind: actor.accountType }).lean();
    assert(station, 409, 'Phân công chưa có trạm hợp lệ. Liên hệ ban tổ chức.', 'STATION_REQUIRED');
    if (req.body.stationId !== undefined) assert(req.body.stationId === String(station._id), 400, 'Trạm không khớp phân công hiện tại.', 'STATION_MISMATCH');
    if (bibNumber !== undefined) assert(typeof bibNumber === 'string' && bibNumber.trim() && bibNumber.trim().length <= 30, 400, 'BIB không hợp lệ.', 'RACE_OPS_INVALID');
    if (registrationId !== undefined) {
      objectId(registrationId, 'Mã vé');
      assert(await Registration.exists({ _id: registrationId, eventId: req.params.eventId, ...(bibNumber ? { bibNumber: bibNumber.trim().toUpperCase() } : {}) }), 404, 'Không tìm thấy vé trong giải này.');
    }
    let report;
    try {
      const medical = payload?.needsMedical === true || payload?.incidentType === 'MEDICAL';
      const save = async session => {
        const expiry = medical ? { purgeAt: (await retention(req.params.eventId, session, true)).purgeAt } : {};
        return (await StationReport.create([{ eventId: req.params.eventId, accountId: actor._id, role: actor.accountType, stationId: station._id,
          kind, severity: kind === 'SUPPLY' ? supplySeverity(payload.item, payload.level) : payload?.needsMedical ? 'HIGH' : severity, payload, bibNumber, registrationId, clientId, occurredAt, createdAt, ...expiry }], { session }))[0];
      };
      report = medical ? await transaction(save) : await save(null);
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern?.clientId) throw error;
      report = await StationReport.findOne({ eventId: req.params.eventId, clientId }).lean();
      assert(report && String(report.accountId) === String(actor._id), 409, 'Mã gửi lại đã được dùng bởi tài khoản khác.', 'REPORT_CLIENT_ID_CONFLICT');
      return res.status(200).json({ report: await presentReport(report) });
    }
    res.status(201).json({ report: await presentReport(report) });
  } catch (error) { next(error); }
}
async function listReports(req, res, next) {
  try {
    await raceOpsContext(req, 'REPORT_READ');
    const { rows: reports, ...cursor } = await raceOpsFeed(StationReport, { eventId: req.params.eventId }, req.query);
    res.set('Cache-Control', 'no-store').json({ reports: await presentReports(reports), ...cursor });
  } catch (error) { next(error); }
}
function manageReport(close) {
  return async (req, res, next) => {
    try {
      const { actor } = await raceOpsContext(req, 'REPORT_MANAGE');
      objectId(req.params.reportId, 'Mã báo cáo');
      const filter = { _id: req.params.reportId, eventId: req.params.eventId };
      const report = await StationReport.findOneAndUpdate({ ...filter, status: { $in: close ? ['OPEN', 'ACKNOWLEDGED'] : ['OPEN'] } }, { $set: close
        ? { status: 'CLOSED', closedBy: actor._id, closedAt: new Date() }
        : { status: 'ACKNOWLEDGED', acknowledgedBy: actor._id, acknowledgedAt: new Date() } }, { new: true, runValidators: true });
      const current = report || await StationReport.findOne(filter).lean();
      assert(current, 404, 'Không tìm thấy báo cáo trong giải này.');
      res.json({ report: await presentReport(current) });
    } catch (error) { next(error); }
  };
}
async function getStats(req, res, next) {
  try { res.set('Cache-Control', 'no-store').json(await stats(req)); } catch (error) { next(error); }
}
async function confirmReportDnf(req, res, next) {
  try { const { status, body } = await confirmDnf(req); res.set('Cache-Control', 'no-store').status(status).json(body); } catch (error) { next(error); }
}
module.exports = { createReport, listReports, acknowledgeReport: manageReport(false), closeReport: manageReport(true), getStats, confirmReportDnf };
