const EventAccount = require('../models/EventAccount');
const Event = require('../models/Event');
const { assert } = require('../lib/errors');
const { objectId, queryKeys } = require('../lib/timingFields');
const { assertCurrentStaff, assertOperating } = require('../services/staffPolicy');
const { lockOperationalEvent } = require('../services/eventPolicy');
const transaction = require('../services/transaction');
const { validTasks, TASKS_ERROR } = require('../../lib/staffTasks.cjs');
const managers = ['EVENT_ADMIN', 'STAFF_MANAGER'];
async function listAssignments(req, res, next) {
  try {
    await assertCurrentStaff(req, null, managers); queryKeys(req.query);
    assertOperating(await Event.findById(req.params.eventId).select('status').lean());
    const accounts = await EventAccount.find({ eventId: req.params.eventId, status: 'ACTIVE', accountType: { $nin: managers } }).select('employeeName accountType assignment').sort({ employeeName: 1, _id: 1 }).lean();
    res.set('Cache-Control', 'no-store').json({ assignments: accounts.map(({ _id, ...row }) => ({ id: _id, ...row })) });
  } catch (error) { next(error); }
}
async function updateTasks(req, res, next) {
  try {
    queryKeys(req.query); objectId(req.params.accountId);
    assert(Object.keys(req.body).length === 1 && validTasks(req.body.tasks), 400, TASKS_ERROR);
    const tasks = req.body.tasks.map(line => line.trim());
    const account = await transaction(async session => {
      assertOperating(await lockOperationalEvent(req.params.eventId, session));
      await assertCurrentStaff(req, session, managers);
      // Chỉ cập nhật danh sách chữ, không dùng endpoint giao việc để cấp hoặc đổi quyền.
      const result = await EventAccount.findOneAndUpdate({ _id: req.params.accountId, eventId: req.params.eventId, status: 'ACTIVE', accountType: { $nin: managers } }, { $set: { 'assignment.tasks': tasks } }, { new: true, runValidators: true, session }).select('employeeName accountType assignment');
      assert(result, 404, 'Không tìm thấy phân công đang hoạt động trong giải.');
      return result;
    });
    res.set('Cache-Control', 'no-store').json({ assignment: { id: account._id, employeeName: account.employeeName, accountType: account.accountType, assignment: account.assignment } });
  } catch (error) { next(error); }
}
module.exports = { listAssignments, updateTasks };
