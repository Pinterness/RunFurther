const Station = require('../models/Station');
const { assert } = require('../lib/errors');
const { isStationRole } = require('../../lib/stationKinds.cjs');

async function stationAssignment({ eventId, accountType, stationId, locationName = '' }, session) {
  assert(typeof locationName === 'string' && locationName.length <= 150, 400, 'Vị trí tối đa 150 ký tự.');
  if (stationId === undefined || stationId === null || stationId === '') {
    assert(!isStationRole(accountType), 400, 'Chọn trạm cho nhân sự đường chạy.');
    return { stationId: null, locationName: locationName.trim() };
  }
  assert(typeof stationId === 'string' && /^[a-f\d]{24}$/i.test(stationId), 400, 'Mã trạm không hợp lệ.');
  const station = await Station.findOne({ _id: stationId, eventId }).session(session);
  assert(station, 400, 'Trạm không tồn tại trong giải này.');
  assert(station.kind === accountType, 400, 'Loại trạm không khớp vai trò được phân công.');
  // Tên/km phải lấy từ bản ghi chung, tránh hai người cùng trạm nhận hai vị trí khác nhau do tự gõ.
  return { stationId: station._id, locationName: station.name, km: station.km };
}
module.exports = { stationAssignment };
