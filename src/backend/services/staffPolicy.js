const EventAccount = require('../models/EventAccount');
const { assert } = require('../lib/errors');
const volunteerRoles = ['CHECKIN', 'RACE_KIT', 'CHECKPOINT', 'MARSHAL', 'WATER_STATION', 'TIMING', 'MEDICAL', 'VOLUNTEER'];
const staffRoles = ['EVENT_ADMIN', 'STAFF_MANAGER', ...volunteerRoles];
const operatingStatuses = ['PUBLISHED', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED'];
// The event lock serializes operations with owner changes to staff assignments.
async function assertCurrentStaff(req, session, roles) {
  const original = req.staffAccount || req.eventAdminAccount;
  const account = original && await EventAccount.findOne({ _id: original._id, eventId: req.params.eventId,
    status: 'ACTIVE', accountType: { $in: roles },
    ...(req.userId ? { userId: req.userId } : { loginCode: req.headers['x-login-code']?.trim().toUpperCase() }),
  }).session(session);
  assert(account, 403, 'Phân công đã thay đổi hoặc bị thu hồi. Hãy đăng nhập lại cổng nhân sự.');
  return account;
}
function assertOperating(event) {
  assert(operatingStatuses.includes(event.status), 409, 'Giải chưa mở, đã hủy hoặc kết thúc. Không thể thực hiện nghiệp vụ.');
}
module.exports = { volunteerRoles, staffRoles, operatingStatuses, assertCurrentStaff, assertOperating };
