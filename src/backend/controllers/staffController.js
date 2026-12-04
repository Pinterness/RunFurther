const { availableEvent, lockOperationalEvent } = require('../services/eventPolicy');
const crypto = require('crypto');
const EventAccount = require('../models/EventAccount');
const Event = require('../models/Event');
const Registration = require('../models/Registration');
const VolunteerApplication = require('../models/VolunteerApplication');
const transaction = require('../services/transaction');
const { assert, escapeRegex } = require('../lib/errors');
const { volunteerRoles: roles, operatingStatuses, assertCurrentStaff, assertOperating } = require('../services/staffPolicy');
const { stationAssignment } = require('../services/stationAssignment');
const { raceOpsCapabilities } = require('../services/raceOpsPolicy');

async function staffLogin(req, res, next) {
  try {
    const { loginCode } = req.body;
    assert(typeof loginCode === 'string' && loginCode.trim(), 400, 'Staff PIN is required.');
    const account = await EventAccount.findOne({ eventId: req.params.eventId, loginCode: loginCode.trim().toUpperCase(), status: 'ACTIVE' }).populate('eventId', 'name');
    assert(account?.eventId, 401, 'Invalid staff PIN.');
    assert(!['EVENT_ADMIN', 'MEDICAL'].includes(account.accountType), 403, 'Chủ giải và Y tế phải đăng nhập bằng tài khoản cá nhân.');
    if (account.userId) assert(await require('../models/User').exists({ _id: account.userId, status: 'ACTIVE', systemRole: { $ne: 'SUPER_ADMIN' } }), 401, 'Tài khoản nhân sự không còn hoạt động.');
    const event = await Event.findOne({ _id: req.params.eventId, ...availableEvent }).select('status completedAt').lean();
    const capabilities = raceOpsCapabilities(event, account.accountType);
    assert(event && (operatingStatuses.includes(event.status) || capabilities.canEditFinish || capabilities.canCloseMedical), 409, 'Giải chưa mở, đã hủy, kết thúc hoặc đang bị tạm ngừng.');
    res.json({ staff: { id: account._id, employeeName: account.employeeName, accountType: account.accountType, eventId: account.eventId._id, eventName: account.eventId.name, loginCode: account.loginCode } });
  } catch (error) { next(error); }
}
async function staffSession(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    const event = await Event.findById(req.params.eventId).select('name slug status completedAt dateInfo location moderation').lean();
    const account = req.staffAccount;
    const application = await VolunteerApplication.findOne({ eventId: req.params.eventId, eventAccountId: account._id, status: 'APPROVED' }).select('reviewNote').lean();
    res.json({ event, staff: { id: account._id, eventId: account.eventId, employeeName: account.employeeName,
      accountType: account.accountType, assignment: account.assignment || {}, assignmentNote: application?.reviewNote || '' }, operational: operatingStatuses.includes(event?.status), raceOps: raceOpsCapabilities(event, account.accountType) });
  } catch (error) { next(error); }
}
// Trạm chỉ cần nhận ra đúng người trước mặt: giữ 2 số đầu và 2 số cuối, phần giữa che đi.
function maskPhone(phone) {
  const value = String(phone || '');
  return value.length <= 4 ? '•'.repeat(value.length) : value.slice(0, 2) + '•'.repeat(value.length - 4) + value.slice(-2);
}
// Các điều kiện tra cứu đều hẹp, để một tình nguyện viên không gõ vài ký tự rồi quét được danh bạ cả giải:
// BIB phải khớp đủ mã, số điện thoại tra theo số cuối, họ tên cần ít nhất 3 ký tự, không tra theo email.
function runnerSearch(q) {
  const regex = escapeRegex(q), conditions = [{ qrToken: q }, { bibNumber: { $regex: '^' + regex + '$', $options: 'i' } }];
  if (/^\d{4,12}$/.test(q)) conditions.push({ 'runnerProfile.phone': { $regex: regex + '$' } });
  else conditions.push({ 'runnerProfile.fullName': { $regex: regex, $options: 'i' } });
  return { $or: conditions };
}
async function searchRunner(req, res, next) {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    assert(q.length >= 3 && q.length <= 120, 400, 'Nhập ít nhất 3 ký tự: số BIB, họ tên, 4 số cuối điện thoại hoặc mã QR.');
    // Hết giải hoặc giải bị hủy thì trạm không còn việc gì cần đọc thông tin người chạy.
    const event = await Event.findById(req.params.eventId).select('status').lean();
    assertOperating(event);
    const search = req.query.mode === 'qr' ? { qrToken: q } : runnerSearch(q);
    const runners = await Registration.find({ eventId: req.params.eventId, ...search })
      .select('bibNumber status runnerProfile.fullName runnerProfile.phone logistics categoryId').populate('categoryId', 'name code distance').sort({ bibNumber: 1, _id: 1 }).limit(21).lean();
    for (const runner of runners) runner.runnerProfile.phone = maskPhone(runner.runnerProfile.phone);
    res.json({ runners: runners.slice(0, 20), hasMore: runners.length > 20 });
  } catch (error) { next(error); }
}
function logisticsAction(kind) {
  return async (req, res, next) => {
    try {
      const { registrationId, qrToken, bibNumber, issuedShirtSize } = req.body;
      if (kind === 'kit' && issuedShirtSize !== undefined) assert(['XS','S','M','L','XL','2XL','XXL','3XL'].includes(issuedShirtSize), 400, 'Size áo cấp phát không hợp lệ.');
      const filter = { eventId: req.params.eventId, status: { $in: ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'] } };
      if (registrationId) {
        assert(typeof registrationId === 'string' && /^[a-f\d]{24}$/i.test(registrationId), 400, 'Mã đăng ký không hợp lệ.');
        filter._id = registrationId;
      }
      else if (typeof qrToken === 'string' && qrToken) filter.qrToken = qrToken;
      else if (typeof bibNumber === 'string' && bibNumber.trim()) filter.bibNumber = bibNumber.trim().toUpperCase();
      else assert(false, 400, 'Registration, QR or BIB is required.');
      const result = await transaction(async session => {
        const event = await lockOperationalEvent(req.params.eventId, session);
        // Giải đã hủy thì vé không còn dùng để nhận kit hay vào cổng (vé vẫn giữ để đối chiếu hoàn tiền sau này).
        assert(event.status !== 'CANCELLED', 409, 'Giải đã hủy. Không check-in hay phát race-kit được nữa.', 'EVENT_CANCELLED');
        assertOperating(event);
        const actor = await assertCurrentStaff(req, session, ['EVENT_ADMIN', 'STAFF_MANAGER', kind === 'checkin' ? 'CHECKIN' : 'RACE_KIT']);
        const registration = await Registration.findOne(filter).session(session);
        assert(registration, 404, 'No eligible registration found.');
        const field = kind === 'checkin' ? 'hasCheckedIn' : 'raceKitIssued';
        const duplicate = registration.logistics[field];
        if (!duplicate) {
          registration.logistics[field] = true;
          registration.logistics[kind === 'checkin' ? 'checkedInAt' : 'raceKitIssuedAt'] = new Date();
          registration.logistics[kind === 'checkin' ? 'checkedInBy' : 'raceKitIssuedBy'] = actor._id;
          if (kind === 'kit') registration.logistics.issuedShirtSize = issuedShirtSize || registration.logistics.shirtSize;
          registration.status = registration.logistics.hasCheckedIn ? 'CHECKED_IN' : 'KIT_COLLECTED';
          await registration.save({ session });
        }
        const safe = await Registration.findById(registration._id).select('bibNumber status runnerProfile.fullName runnerProfile.phone logistics categoryId').populate('categoryId', 'name code distance').session(session).lean();
        // Che số điện thoại như ô tra cứu (PR #39); phản hồi này hiện ngay trên màn của tình nguyện viên.
        safe.runnerProfile.phone = maskPhone(safe.runnerProfile.phone);
        return { registration: safe, [kind === 'checkin' ? 'alreadyCheckedIn' : 'alreadyIssued']: duplicate, message: duplicate ? 'Đã thực hiện trước đó.' : 'Thao tác thành công.' };
      });
      res.json(result);
    } catch (error) { next(error); }
  };
}
async function applyVolunteer(req, res, next) {
  try {
    const { applicant, desiredRole = 'VOLUNTEER' } = req.body;
    assert(applicant && ['fullName', 'email', 'phone'].every(k => typeof applicant[k] === 'string' && applicant[k].trim()), 400, 'Name, email and phone are required.');
    assert(roles.includes(desiredRole), 400, 'Invalid volunteer role.');
    assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicant.email.trim()) && applicant.email.length <= 254, 400, 'Email không hợp lệ.');
    assert(/^[+\d\s().-]{8,30}$/.test(applicant.phone.trim()), 400, 'Số điện thoại không hợp lệ.');
    const application = await transaction(async session => {
      const event = await lockOperationalEvent(req.params.eventId, session);
      assertOperating(event);
      assert(event.dateInfo.raceDate > new Date(), 409, 'Giải đã qua thời hạn nhận tình nguyện viên.');
      const identity = [{ 'applicant.email': applicant.email.trim().toLowerCase() }];
      if (req.userId) identity.push({ userId: req.userId });
      assert(!await VolunteerApplication.exists({ eventId: event._id, status: { $in: ['PENDING', 'APPROVED'] }, $or: identity }).session(session), 409, 'Bạn đã có đơn chờ duyệt hoặc phân công trong giải này. Hãy xem đơn hiện tại hoặc liên hệ ban tổ chức.');
      return (await VolunteerApplication.create([{ eventId: event._id, userId: req.userId || null, applicant, desiredRole }], { session }))[0];
    });
    res.status(201).json({ application, message: 'Đã gửi đơn tình nguyện viên.' });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Email này đã có đơn đang chờ duyệt cho giải. Vui lòng theo dõi đơn trong tài khoản hoặc liên hệ ban tổ chức.' });
    next(error);
  }
}
async function listVolunteerApplications(req, res, next) {
  try {
    const filter = { eventId: req.params.eventId };
    if (req.query.status) {
      assert(['PENDING', 'APPROVED', 'REJECTED'].includes(req.query.status), 400, 'Invalid application status.');
      filter.status = req.query.status;
    }
    const page = Number(req.query.page || 1), limit = 50;
    assert(Number.isSafeInteger(page) && page > 0, 400, 'Invalid page.');
    const [applications, total] = await Promise.all([
      VolunteerApplication.find(filter).select('-loginCode').sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      VolunteerApplication.countDocuments(filter),
    ]);
    res.json({ applications, total, page, totalPages: Math.max(1, Math.ceil(total / limit)) });
  } catch (error) { next(error); }
}
async function listMyVolunteerApplications(req, res, next) {
  try {
    const page = Number(req.query.page || 1), limit = 20;
    assert(Number.isSafeInteger(page) && page > 0, 400, 'Invalid page.');
    const filter = { userId: req.userId };
    const [applications, total] = await Promise.all([
      VolunteerApplication.find(filter).select('-loginCode -reviewedBy -applicant -userId')
        .populate('eventId', 'name slug status moderation.state')
        .populate({ path: 'eventAccountId', match: { userId: req.userId }, select: 'eventId accountType loginCode status assignment' })
        .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      VolunteerApplication.countDocuments(filter),
    ]);
    res.json({ applications: applications.map(({ eventAccountId: account, ...application }) => ({
      ...application,
      assignedRole: account?.accountType || application.assignedRole,
      assignment: account?.assignment || null,
      accessStatus: account?.status || null,
      // Read the current credential, never the obsolete copy saved when approving.
      loginCode: application.status === 'APPROVED' && account?.accountType !== 'MEDICAL' && account?.status === 'ACTIVE' && operatingStatuses.includes(application.eventId?.status) && String(account.eventId) === String(application.eventId?._id)
        && !['HIDDEN', 'SUSPENDED'].includes(application.eventId?.moderation?.state) ? account.loginCode : null,
    })), total, page, totalPages: Math.max(1, Math.ceil(total / limit)) });
  } catch (error) { next(error); }
}
async function reviewVolunteerApplication(req, res, next) {
  try {
    const { status, assignedRole, reviewNote = '', locationName = '', stationId, tasks } = req.body;
    assert(['APPROVED', 'REJECTED'].includes(status), 400, 'Invalid review status.');
    assert(typeof reviewNote === 'string' && reviewNote.length <= 300, 400, 'Review note must be at most 300 characters.');
    assert(typeof locationName === 'string' && locationName.length <= 150, 400, 'Vị trí tối đa 150 ký tự.');
    const result = await transaction(async session => {
      const event = await lockOperationalEvent(req.params.eventId, session);
      assertOperating(event);
      await assertCurrentStaff(req, session, ['EVENT_ADMIN', 'STAFF_MANAGER']);
      const application = await VolunteerApplication.findOne({ _id: req.params.applicationId, eventId: req.params.eventId }).session(session);
      assert(application, 404, 'Application not found.');
      if (application.status !== 'PENDING') {
        assert(application.status === status, 409, 'Application already reviewed.');
        const account = application.eventAccountId && await EventAccount.findOne({ _id: application.eventAccountId, eventId: req.params.eventId, status: 'ACTIVE' }).session(session);
        const code = account?.accountType === 'MEDICAL' ? null : account?.loginCode || null;
        return { application: { ...application.toObject(), loginCode: code }, loginCode: code };
      }
      assert(status !== 'REJECTED' || reviewNote.trim(), 400, 'Nhập lý do từ chối.');
      if (status === 'APPROVED' && application.userId) {
        assert(await require('../models/User').exists({ _id: application.userId, status: 'ACTIVE', systemRole: { $ne: 'SUPER_ADMIN' } }).session(session), 409, 'Tài khoản ứng viên không còn đủ điều kiện hoạt động.');
        assert(!await EventAccount.exists({ eventId: req.params.eventId, userId: application.userId, status: 'ACTIVE' }).session(session), 409, 'Người này đã có phân công. Hãy cập nhật tại mục Nhân sự.');
      }
      const reviewer = req.userId || req.staffAccount?.userId || req.staffAccount?.createdBy;
      application.status = status;
      application.reviewedBy = reviewer;
      application.reviewedAt = new Date();
      application.reviewNote = reviewNote;
      if (status === 'APPROVED') {
        const role = assignedRole || application.desiredRole;
        assert(roles.includes(role), 400, 'Volunteer applications cannot grant administrative roles.');
        assert(role !== 'MEDICAL' || application.userId, 400, 'Y tế cần tài khoản thật. Ứng viên phải gửi đơn khi đã đăng nhập.');
        const assignment = await stationAssignment({ eventId: req.params.eventId, accountType: role, stationId, locationName, tasks }, session);
        let pin;
        do { pin = crypto.randomBytes(8).toString('hex').toUpperCase(); }
        while (await EventAccount.exists({ eventId: req.params.eventId, loginCode: pin }).session(session));
        const [account] = await EventAccount.create([{ eventId: req.params.eventId, userId: application.userId, employeeName: application.applicant.fullName, accountType: role, assignment, loginCode: pin, createdBy: reviewer }], { session });
        application.assignedRole = role;
        application.loginCode = role === 'MEDICAL' ? undefined : pin;
        application.eventAccountId = account._id;
      }
      await application.save({ session });
      return { application, loginCode: application.loginCode, message: 'Đã xử lý đơn.' };
    });
    res.json(result);
  } catch (error) { next(error); }
}
module.exports = { staffLogin, staffSession, searchRunner, checkinRunner: logisticsAction('checkin'), issueRaceKit: logisticsAction('kit'), applyVolunteer, listVolunteerApplications, listMyVolunteerApplications, reviewVolunteerApplication };

