const { createHash } = require('node:crypto');
const OpsBroadcast = require('../models/OpsBroadcast');
const { UUID } = require('../lib/raceOpsFields');
const { assert } = require('../lib/errors');
const { staffRoles } = require('../services/staffPolicy');
const { raceOpsContext } = require('../services/raceOpsPolicy');
const { raceOpsFeed } = require('../services/raceOpsFeed');

const audienceFilter = role => ({ $or: [{ audience: 'ALL' }, { audience: role }] });
function presentBroadcast(record, actor) {
  const { readBy = [], requestHash, ...value } = record.toObject ? record.toObject() : record;
  return { ...value, read: readBy.some(id => String(id) === String(actor._id)) };
}
async function createBroadcast(req, res, next) {
  try {
    const { actor } = await raceOpsContext(req, 'BROADCAST_CREATE');
    const input = req.body;
    assert(typeof input.clientId === 'string' && UUID.test(input.clientId.trim()), 400, 'Mã gửi lại phải là UUID hợp lệ.', 'RACE_OPS_INVALID');
    assert(typeof input.message === 'string' && input.message.trim() && input.message.trim().length <= 2000, 400, 'Nhập nội dung bảng tin, tối đa 2.000 ký tự.', 'RACE_OPS_INVALID');
    assert(input.audience === 'ALL' || (Array.isArray(input.audience) && input.audience.length > 0 && input.audience.every(role => typeof role === 'string' && staffRoles.includes(role))), 400, 'Đối tượng nhận phải là ALL hoặc danh sách vai trò hợp lệ.', 'RACE_OPS_INVALID');
    const clientId = input.clientId.trim().toLowerCase(), message = input.message.trim();
    const audience = input.audience === 'ALL' ? 'ALL' : [...new Set(input.audience)].sort();
    const requestHash = createHash('sha256').update(JSON.stringify({ audience, message })).digest('hex');
    let broadcast;
    try {
      broadcast = await OpsBroadcast.create({ eventId: req.params.eventId, audience, message, createdBy: actor._id, clientId, requestHash });
    } catch (error) {
      if (error.code !== 11000 || !error.keyPattern?.clientId) throw error;
      broadcast = await OpsBroadcast.findOne({ eventId: req.params.eventId, clientId }).select('+requestHash').lean();
      // Giữ bằng chứng gửi lại trong DB để khởi động lại API vẫn nhận ra lệnh đã lưu.
      assert(broadcast && String(broadcast.createdBy) === String(actor._id) && broadcast.requestHash === requestHash,
        409, 'Mã gửi lại đã được dùng cho nội dung hoặc người tạo khác.', 'BROADCAST_CLIENT_ID_CONFLICT');
      return res.status(200).json({ broadcast: presentBroadcast(broadcast, actor) });
    }
    res.status(201).json({ broadcast: presentBroadcast(broadcast, actor) });
  } catch (error) { next(error); }
}
async function listBroadcasts(req, res, next) {
  try {
    const { actor } = await raceOpsContext(req, 'BROADCAST_READ');
    const { rows, ...cursor } = await raceOpsFeed(OpsBroadcast, { eventId: req.params.eventId, ...audienceFilter(actor.accountType) }, req.query);
    res.set('Cache-Control', 'no-store').json({ broadcasts: rows.map(row => presentBroadcast(row, actor)), ...cursor });
  } catch (error) { next(error); }
}
async function readBroadcast(req, res, next) {
  try {
    const { actor } = await raceOpsContext(req, 'BROADCAST_READ');
    assert(typeof req.params.broadcastId === 'string' && /^[a-f\d]{24}$/i.test(req.params.broadcastId), 400, 'Mã bảng tin không hợp lệ.', 'RACE_OPS_INVALID');
    const broadcast = await OpsBroadcast.findOneAndUpdate({ _id: req.params.broadcastId, eventId: req.params.eventId, ...audienceFilter(actor.accountType) },
      { $addToSet: { readBy: actor._id } }, { new: true, runValidators: true });
    assert(broadcast, 404, 'Không tìm thấy bảng tin dành cho bạn trong giải này.');
    res.json({ broadcast: presentBroadcast(broadcast, actor) });
  } catch (error) { next(error); }
}
module.exports = { createBroadcast, listBroadcasts, readBroadcast };
