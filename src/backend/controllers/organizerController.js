const { lockOperationalEvent } = require('../services/eventPolicy');
const transaction = require('../services/transaction');
const crypto = require('crypto');
const Event = require('../models/Event');
const Category = require('../models/EventCategory');
const EventAccount = require('../models/EventAccount');
const User = require('../models/User');
const { assert } = require('../lib/errors');
const { stationAssignment } = require('../services/stationAssignment');
const { isStationRole } = require('../../lib/stationKinds.cjs');
const roles = ['STAFF_MANAGER', 'CHECKIN', 'RACE_KIT', 'CHECKPOINT', 'MARSHAL', 'TIMING', 'WATER_STATION', 'MEDICAL', 'VOLUNTEER'];
async function getEvent(req, res, next) {
  try {
    const event = await Event.findById(req.params.eventId).lean();
    assert(event, 404, 'Không tìm thấy sự kiện.');
    const categories = await Category.find({ eventId: event._id }).sort({ distance: 1 }).lean();
    res.json({ event, categories });
  } catch (error) { next(error); }
}
async function listStaff(req, res, next) {
  try {
    const accounts = await EventAccount.find({ eventId: req.params.eventId }).populate('userId', 'fullName email').sort({ createdAt: -1 }).lean();
    // Chủ giải và Y tế dùng tài khoản thật nên không đưa mã nhân sự vào phản hồi.
    res.json({ accounts: accounts.map(account => ['EVENT_ADMIN', 'MEDICAL'].includes(account.accountType) ? { ...account, loginCode: undefined } : account) });
  } catch (error) { next(error); }
}
async function createStaff(req, res, next) {
  try {
    const { employeeName, accountType, email, locationName = '', stationId, tasks } = req.body;
    assert(roles.includes(accountType), 400, 'Vai trò nhân sự không hợp lệ. Không thể cấp thêm EVENT_ADMIN.');
    assert(typeof employeeName === 'string' && employeeName.trim(), 400, 'Nhập tên nhân sự.');
    assert(typeof locationName === 'string', 400, 'Vị trí không hợp lệ.');
    let userId = null;
    if (email) {
      assert(typeof email === 'string', 400, 'Email không hợp lệ.');
      const user = await User.findOne({ email: email.trim().toLowerCase(), status: 'ACTIVE', systemRole: { $ne: 'SUPER_ADMIN' } });
      assert(user, 400, 'Email chưa có tài khoản đang hoạt động. Bỏ trống để nhân sự dùng mã đăng nhập.');
      userId = user._id;
    }
    assert(accountType !== 'MEDICAL' || userId, 400, 'Y tế bắt buộc có email tài khoản đang hoạt động.');
    const account = await transaction(async session => {
      await lockOperationalEvent(req.params.eventId, session);
      const assignment = await stationAssignment({ eventId: req.params.eventId, accountType, stationId, locationName, tasks }, session);
      if (userId) assert(!await EventAccount.exists({ eventId: req.params.eventId, userId, status: 'ACTIVE' }).session(session), 409, 'Tài khoản đã có phân công đang hoạt động trong giải. Hãy chỉnh phân công hiện tại.');
      return (await EventAccount.create([{ eventId: req.params.eventId, employeeName, accountType, userId, assignment, loginCode: crypto.randomBytes(8).toString('hex').toUpperCase(), createdBy: req.userId }], { session }))[0];
    });
    res.status(201).json({ account: account.accountType === 'MEDICAL' ? { ...account.toObject(), loginCode: undefined } : account });
  } catch (error) { next(error); }
}
async function updateStaff(req, res, next) {
  try {
    const account = await transaction(async session => {
    await lockOperationalEvent(req.params.eventId, session);
    const account = await EventAccount.findOne({ _id: req.params.accountId, eventId: req.params.eventId }).session(session);
    assert(account, 404, 'Không tìm thấy nhân sự trong sự kiện này.');
    assert(account.accountType !== 'EVENT_ADMIN', 403, 'Không thay đổi chủ sự kiện qua phân công nhân sự.');
    if (req.body.accountType !== undefined) assert(roles.includes(req.body.accountType), 400, 'Vai trò không hợp lệ.');
    const accountType = req.body.accountType ?? account.accountType;
    // Phân công cũ thiếu tài khoản vẫn phải thu hồi được, nhưng không thể cấp hoặc mở lại quyền Y tế.
    const revokingMedical = account.accountType === 'MEDICAL' && req.body.status === 'INACTIVE';
    if (accountType === 'MEDICAL' && !revokingMedical) assert(account.userId && await User.exists({ _id: account.userId, status: 'ACTIVE', systemRole: { $ne: 'SUPER_ADMIN' } }).session(session), 400, 'Y tế bắt buộc gắn tài khoản đang hoạt động. Hãy tạo phân công bằng email tài khoản.');
    // Khóa quyền/đổi mã vẫn dùng được với phân công cũ chưa có trạm; chỉ kiểm trạm khi sửa phân công.
    if (['accountType', 'locationName', 'stationId', 'tasks'].some(key => req.body[key] !== undefined)) {
      const assignment = await stationAssignment({ eventId: req.params.eventId, accountType,
        stationId: req.body.stationId !== undefined ? req.body.stationId : isStationRole(accountType) ? account.assignment?.stationId?.toString() : null,
        locationName: req.body.locationName !== undefined ? req.body.locationName : account.assignment?.locationName || '',
        tasks: req.body.tasks !== undefined ? req.body.tasks : account.assignment?.tasks,
      }, session);
      if (String(account.assignment?.stationId || '') !== String(assignment.stationId || '') || account.accountType !== accountType) {
        const endedAt = new Date();
        if (account.accountType === 'CHECKPOINT' && account.assignment?.stationId) account.checkpointHistory.push({
          stationId: account.assignment.stationId, assignedAt: account.assignmentSince || account.createdAt, endedAt,
        });
        account.assignmentSince = endedAt;
      }
      account.assignment = assignment;
    }
    account.accountType = accountType;
    if (req.body.status !== undefined) { assert(['ACTIVE', 'INACTIVE'].includes(req.body.status), 400, 'Trạng thái không hợp lệ.'); account.status = req.body.status; }
    if (req.body.rotateCode === true) account.loginCode = crypto.randomBytes(8).toString('hex').toUpperCase();
    if (account.status === 'ACTIVE' && account.userId) assert(!await EventAccount.exists({ eventId: req.params.eventId, userId: account.userId, status: 'ACTIVE', _id: { $ne: account._id } }).session(session), 409, 'Người này đã có phân công khác đang hoạt động trong giải.');
    await account.save({ session });
    return account;
    });
    res.json({ account: account.accountType === 'MEDICAL' ? { ...account.toObject(), loginCode: undefined } : account });
  } catch (error) { next(error); }
}
module.exports = { getEvent, listStaff, createStaff, updateStaff };
