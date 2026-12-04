const Event = require('../models/Event');
const { assert } = require('../lib/errors');
const { assertCurrentStaff, operatingStatuses, staffRoles } = require('./staffPolicy');
const { STATION_KINDS } = require('../../lib/stationKinds.cjs');
const reportRoles = Object.keys(STATION_KINDS);
const opsRoles = ['EVENT_ADMIN', 'STAFF_MANAGER'];
const timingRoles = ['EVENT_ADMIN', 'TIMING'];
const actionRoles = {
  REPORT_CREATE: reportRoles, REPORT_READ: opsRoles, REPORT_MANAGE: opsRoles,
  BROADCAST_CREATE: opsRoles, BROADCAST_READ: staffRoles,
  START_CREATE: timingRoles, START_READ: [...timingRoles, 'STAFF_MANAGER'],
  FINISH_CREATE: timingRoles, FINISH_READ: timingRoles, FINISH_EDIT: timingRoles, MEDICAL_CLOSE: ['EVENT_ADMIN', 'MEDICAL'],
  STATS_READ: [...timingRoles, 'STAFF_MANAGER'], DNF_CONFIRM: ['EVENT_ADMIN'],
  CHECKPOINT_PASS: ['CHECKPOINT'], CHECKPOINT_CONFIG: opsRoles, CHECKPOINT_REVIEW: opsRoles, DQ_CONFIRM: ['EVENT_ADMIN'],
  WATER_READ: [...opsRoles, 'WATER_STATION'], HEALTH_READ: ['EVENT_ADMIN', 'MEDICAL'],
  MEDICAL_READ: ['EVENT_ADMIN', 'MEDICAL'], MEDICAL_CREATE: ['EVENT_ADMIN', 'MEDICAL'], MEDICAL_POLICY: ['EVENT_ADMIN'],
};
const GRACE_MS = 72 * 60 * 60 * 1000;
function canRaceOps(event, role, action, now = new Date()) {
  if (!event || !actionRoles[action]?.includes(role) || ['HIDDEN', 'SUSPENDED'].includes(event.moderation?.state)) return false;
  if (operatingStatuses.includes(event.status)) return true;
  if (event.status !== 'COMPLETED' || !event.completedAt || !['FINISH_EDIT', 'FINISH_READ', 'START_READ', 'STATS_READ', 'MEDICAL_CLOSE', 'MEDICAL_READ', 'MEDICAL_POLICY'].includes(action)) return false;
  if (['START_READ', 'FINISH_READ', 'STATS_READ'].includes(action) && !timingRoles.includes(role)) return false;
  const completedAt = new Date(event.completedAt).getTime();
  return Number.isFinite(completedAt) && +now >= completedAt && +now < completedAt + GRACE_MS;
}
function raceOpsCapabilities(event, role, now = new Date()) {
  const at = event?.completedAt ? new Date(event.completedAt).getTime() : NaN;
  return { canCreateReport: canRaceOps(event, role, 'REPORT_CREATE', now), canReadReports: canRaceOps(event, role, 'REPORT_READ', now),
    canManageReports: canRaceOps(event, role, 'REPORT_MANAGE', now), canEditFinish: canRaceOps(event, role, 'FINISH_EDIT', now),
    canStart: canRaceOps(event, role, 'START_CREATE', now),
    canConfirmDnf: canRaceOps(event, role, 'DNF_CONFIRM', now),
    canCreateCheckpointPass: canRaceOps(event, role, 'CHECKPOINT_PASS', now), canConfirmDq: canRaceOps(event, role, 'DQ_CONFIRM', now),
    canReviewCheckpoints: canRaceOps(event, role, 'CHECKPOINT_REVIEW', now), canConfigureCheckpoints: canRaceOps(event, role, 'CHECKPOINT_CONFIG', now),
    canCloseMedical: canRaceOps(event, role, 'MEDICAL_CLOSE', now), canReadBroadcasts: canRaceOps(event, role, 'BROADCAST_READ', now),
    canReadMedical: canRaceOps(event, role, 'MEDICAL_READ', now), canCreateMedical: canRaceOps(event, role, 'MEDICAL_CREATE', now),
    canCreateBroadcast: canRaceOps(event, role, 'BROADCAST_CREATE', now), graceUntil: Number.isFinite(at) ? new Date(at + GRACE_MS).toISOString() : null };
}
async function raceOpsContext(req, action, session = null) {
  const actor = await assertCurrentStaff(req, session, actionRoles[action] || []);
  // Báo cáo không sửa Event: các trạm được ghi độc lập, không tranh một document khóa chung.
  const event = await Event.findById(req.params.eventId).select('status completedAt moderation dateInfo.raceDate').session(session).lean();
  assert(canRaceOps(event, actor.accountType, action), 409, 'Giải hiện không cho phép thao tác ngày đua này.', 'RACE_OPS_CLOSED');
  return { actor, event };
}
module.exports = { reportRoles, opsRoles, timingRoles, canRaceOps, raceOpsCapabilities, raceOpsContext };
