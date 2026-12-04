const INCIDENTS = { MEDICAL: 'Người chạy ngã hoặc cần y tế', OBSTACLE: 'Xe hoặc vật cản vào đường chạy', DIRECTION: 'Biển chỉ dẫn hỏng hoặc lạc hướng', CROWD: 'Đám đông chắn đường', OTHER: 'Sự cố khác' };
function marshalReport(incidentType, location, note = '') {
  if (!Object.hasOwn(INCIDENTS, incidentType) || typeof location !== 'string' || location.trim().length > 150 || typeof note !== 'string' || note.trim().length > 1500) throw Error('Loại sự cố, vị trí hoặc ghi chú không hợp lệ.');
  return { kind: incidentType === 'MEDICAL' ? 'URGENT' : 'INCIDENT', severity: incidentType === 'MEDICAL' ? 'HIGH' : 'MEDIUM',
    payload: { incidentType, location: location.trim(), reason: INCIDENTS[incidentType] + (note.trim() ? ': ' + note.trim() : ''), ...(incidentType === 'MEDICAL' ? { needsMedical: true } : {}) } };
}
module.exports = { INCIDENTS, marshalReport };
