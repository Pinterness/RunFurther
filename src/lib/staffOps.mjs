export const isUrgentReport = row => (row.kind === 'URGENT' || row.kind === 'SUPPLY' && row.severity === 'HIGH') && row.status === 'OPEN';
const urgent = isUrgentReport;
export function reportHandling(report) {
  return [['acknowledged', 'Đã nhận'], ['closed', 'Đã đóng']].flatMap(([field, label]) => report[`${field}At`] ?
    [`${label}: ${report[`${field}ByName`] || 'Chưa có tên'}, lúc ${new Date(report[`${field}At`]).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`] : []);
}
export const canConfirmDnf = session => session.staff?.accountType === 'EVENT_ADMIN' && session.raceOps?.canConfirmDnf === true;
export function opsTotals(stats) {
  const total = { started: 0, finished: 0, dnf: 0, dq: 0, dnfPending: 0, onCourse: 0, unassignedFinishCount: stats.unassignedFinishCount };
  for (const category of stats.categories) for (const key of ['started', 'finished', 'dnf', 'dq', 'dnfPending', 'onCourse']) total[key] += category[key] ?? 0;
  return total;
}
export const newUrgentReports = (previous, current) => current.filter(row => urgent(row) && !previous.some(old => old._id === row._id && urgent(old)));
export const filterOpsReports = (rows, stationId, severity) => rows.filter(row => (!stationId || row.stationId === stationId) && (!severity || row.severity === severity))
  .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b._id.localeCompare(a._id));
export const latestSweep = rows => rows.filter(row => row.kind === 'SWEEP').sort((a, b) => (b.occurredAt || b.createdAt).localeCompare(a.occurredAt || a.createdAt) || b._id.localeCompare(a._id))[0] || null;
