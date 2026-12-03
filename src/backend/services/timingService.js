const StartGun = require('../models/StartGun');
const TimingGuard = require('../models/TimingGuard');
const EventCategory = require('../models/EventCategory');
const { assert } = require('../lib/errors');
const fields = require('../lib/timingFields');
const { raceOpsContext } = require('./raceOpsPolicy');
const { timingCommand } = require('./timingCommands');

function lockTimingScope(eventId, categoryId, session) {
  return TimingGuard.findOneAndUpdate({ eventId, categoryId }, { $inc: { revision: 1 } }, { upsert: true, new: true, session }).lean();
}
async function startGunForFinish(eventId, categoryId, wave, session) {
  const guard = await lockTimingScope(eventId, categoryId, session);
  const guns = await StartGun.find({ eventId, categoryId, wave: { $in: [wave, ''] } }).session(session).lean();
  const gun = guns.find(item => item.wave === wave) || guns.find(item => item.wave === '');
  assert(gun, 409, 'Cự ly/đợt này chưa có súng xuất phát.', 'START_REQUIRED');
  await TimingGuard.updateOne({ _id: guard._id }, { $addToSet: { finishedWaves: wave } }, { session });
  await StartGun.updateOne({ _id: gun._id }, { $set: { locked: true } }, { session });
  return gun;
}
async function saveStart(req) {
  const { actor } = await raceOpsContext(req, 'START_CREATE');
  const data = { categoryId: fields.objectId(req.body.categoryId, 'Mã cự ly'), wave: fields.wave(req.body.wave), startedAt: fields.utcDate(req.body.startedAt), confirm: req.body.confirm === undefined ? false : req.body.confirm };
  fields.invalid(typeof data.confirm === 'boolean', 'Xác nhận bấm lại phải là true hoặc false.');
  const clientId = fields.clientId(req.body.clientId), eventId = req.params.eventId;
  return timingCommand({ eventId, accountId: actor._id, clientId, action: 'START', target: data.categoryId + ':' + data.wave, payload: data }, async session => {
    await raceOpsContext(req, 'START_CREATE', session);
    fields.assertClock(data.startedAt);
    assert(await EventCategory.exists({ _id: data.categoryId, eventId }).session(session), 404, 'Không tìm thấy cự ly trong giải này.', 'CATEGORY_NOT_FOUND');
    const guard = await lockTimingScope(eventId, data.categoryId, session);
    let gun = await StartGun.findOne({ eventId, categoryId: data.categoryId, wave: data.wave }).session(session);
    assert(!gun?.locked && !guard.finishedWaves.includes(data.wave), 409, 'Đã có lần về đích trong phạm vi súng này. Không thể đổi mốc xuất phát.', 'START_LOCKED');
    assert(!gun || data.confirm, 409, 'Cần xác nhận trước khi bấm lại súng.', 'START_CONFIRM_REQUIRED');
    const status = gun ? 200 : 201;
    if (!gun) gun = new StartGun({ eventId, categoryId: data.categoryId, wave: data.wave });
    else gun.revision += 1;
    gun.startedAt = data.startedAt;
    gun.history.push({ revision: gun.revision, startedAt: data.startedAt, accountId: actor._id, clientId, recordedAt: new Date() });
    await gun.save({ session });
    return { status, body: { startGun: gun } };
  });
}
async function listStarts(req) {
  await raceOpsContext(req, 'START_READ');
  fields.queryKeys(req.query);
  fields.invalid(!Object.keys(req.body || {}).length, 'Danh sách súng không nhận body.');
  return { startGuns: await StartGun.find({ eventId: req.params.eventId }).sort({ categoryId: 1, wave: 1 }).lean() };
}
module.exports = { saveStart, listStarts, lockTimingScope, startGunForFinish };
