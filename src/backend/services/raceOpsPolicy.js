const Event = require('../models/Event');
const { assert } = require('../lib/errors');
const { assertCurrentStaff, operatingStatuses, staffRoles } = require('./staffPolicy');
const { STATION_KINDS } = require('../../lib/stationKinds.cjs');
const reportRoles = Object.keys(STATION_KINDS);
const opsRoles = ['EVENT_ADMIN', 'STAFF_MANAGER'];
const actionRoles = {
  REPORT_CREATE: reportRoles, REPORT_READ: opsRoles, REPORT_MANAGE: opsRoles,
  BROADCAST_CREATE: opsRoles, BROADCAST_READ: staffRoles,
  FINISH_EDIT: ['EVENT_ADMIN', 'TIMING'], MEDICAL_CLOSE: ['EVENT_ADMIN', 'MEDICAL'],
};
const GRACE_MS = 72 * 60 * 60 * 1000;
function canRaceOps(event, role, action, now = new Date()) {
  if (!event || !actionRoles[action]?.includes(role) || ['HIDDEN', 'SUSPENDED'].includes(event.moderation?.state)) return false;
  if (operatingStatuses.includes(event.status)) return true;
  if (event.status !== 'COMPLETED' || !event.completedAt || !['FINISH_EDIT', 'MEDICAL_CLOSE'].includes(action)) return false;
  const completedAt = new Date(event.completedAt).getTime();
  return Number.isFinite(completedAt) && +now >= completedAt && +now < completedAt + GRACE_MS;
}
function raceOpsCapabilities(event, role, now = new Date()) {
  const at = event?.completedAt ? new Date(event.completedAt).getTime() : NaN;
  return { canCreateReport: canRaceOps(event, role, 'REPORT_CREATE', now), canReadReports: canRaceOps(event, role, 'REPORT_READ', now),
    canManageReports: canRaceOps(event, role, 'REPORT_MANAGE', now), canEditFinish: canRaceOps(event, role, 'FINISH_EDIT', now),
    canCloseMedical: canRaceOps(event, role, 'MEDICAL_CLOSE', now), canReadBroadcasts: canRaceOps(event, role, 'BROADCAST_READ', now),
    canCreateBroadcast: canRaceOps(event, role, 'BROADCAST_CREATE', now), graceUntil: Number.isFinite(at) ? new Date(at + GRACE_MS).toISOString() : null };
}
async function raceOpsContext(req, action) {
  const actor = await assertCurrentStaff(req, null, actionRoles[action] || []);
  // Báo cáo không sửa Event: các trạm được ghi độc lập, không tranh một document khóa chung.
  const event = await Event.findById(req.params.eventId).select('status completedAt moderation').lean();
  assert(canRaceOps(event, actor.accountType, action), 409, 'Giải hiện không cho phép thao tác ngày đua này.', 'RACE_OPS_CLOSED');
  return { actor, event };
}
module.exports = { reportRoles, opsRoles, canRaceOps, raceOpsCapabilities, raceOpsContext };
