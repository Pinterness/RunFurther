// Chỉ dẫn tới những màn đã có nghiệp vụ trong cây.
export const staffStationScreens = ['ops', 'timing', 'water', 'medical', 'checkpoint', 'marshal', 'support'];
export const staffCapabilities = session => ({ canTime: session.raceOps?.canEditFinish === true, canOps: session.raceOps?.canReadReports === true });
export function staffDestination(session, screens = staffStationScreens) {
  const { canTime, canOps } = staffCapabilities(session), role = session.staff?.accountType;
  if (canOps && ['EVENT_ADMIN', 'STAFF_MANAGER'].includes(role) && screens.includes('ops')) return '/ops';
  if (canTime && ['EVENT_ADMIN', 'TIMING'].includes(role) && screens.includes('timing')) return '/timing';
  if (role === 'WATER_STATION' && session.raceOps?.canCreateReport && screens.includes('water')) return '/water';
  if (role === 'MEDICAL' && session.raceOps?.canReadMedical && screens.includes('medical')) return '/medical';
  if (role === 'CHECKPOINT' && session.raceOps?.canCreateCheckpointPass && screens.includes('checkpoint')) return '/checkpoint';
  if (role === 'MARSHAL' && session.raceOps?.canCreateReport && screens.includes('marshal')) return '/marshal';
  if (role === 'VOLUNTEER' && session.raceOps?.canCreateReport && screens.includes('support')) return '/support';
  return '';
}
export function staffLoginDestination(session, screens = staffStationScreens) {
  const destination = staffDestination(session, screens);
  if (destination) return destination;
  if (session.operational && session.staff?.accountType === 'CHECKIN') return '/checkin';
  if (session.operational && session.staff?.accountType === 'RACE_KIT') return '/race-kit';
  return '';
}
export function staffAssignmentDestination(session, screens = staffStationScreens) {
  // Người quản lý còn duyệt đơn tình nguyện viên tại trang phân công hiện có.
  if (['EVENT_ADMIN', 'STAFF_MANAGER'].includes(session.staff?.accountType)) return '';
  return staffDestination(session, screens);
}
export const keepStaffSession = error => ![401, 403, 404].includes(error?.status);
