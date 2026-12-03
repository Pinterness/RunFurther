const Station = require('../models/Station');
const { STATION_KINDS } = require('../../lib/stationKinds.cjs');
const { assert } = require('../lib/errors');
const transaction = require('../services/transaction');
const { lockOperationalEvent } = require('../services/eventPolicy');
const { assertCurrentStaff } = require('../services/staffPolicy');
const managers = ['EVENT_ADMIN', 'STAFF_MANAGER'];

async function listStations(req, res, next) {
  try {
    await assertCurrentStaff(req, null, managers);
    const stations = await Station.find({ eventId: req.params.eventId }).sort({ km: 1, name: 1, _id: 1 }).lean();
    res.json({ stations });
  } catch (error) { next(error); }
}
async function createStation(req, res, next) {
  try {
    const { name, km, kind } = req.body;
    assert(typeof name === 'string' && name.trim() && name.trim().length <= 150, 400, 'Nhập tên trạm, tối đa 150 ký tự.');
    assert(typeof km === 'number' && Number.isFinite(km) && km >= 0, 400, 'Km của trạm phải là số không âm.');
    assert(typeof kind === 'string' && Object.hasOwn(STATION_KINDS, kind), 400, 'Loại trạm đường chạy không hợp lệ.');
    const station = await transaction(async session => {
      // Tạo trạm là chuẩn bị phân công, dùng cùng khóa với sửa nhân sự để giữ quyền hiện tại.
      await lockOperationalEvent(req.params.eventId, session);
      await assertCurrentStaff(req, session, managers);
      return (await Station.create([{ eventId: req.params.eventId, name, km, kind }], { session }))[0];
    });
    res.status(201).json({ station });
  } catch (error) { next(error); }
}
module.exports = { listStations, createStation };
