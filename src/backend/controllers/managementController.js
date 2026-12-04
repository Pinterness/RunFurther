const mongoose = require('mongoose');
const { lockOperationalEvent } = require('../services/eventPolicy');
const Event = require('../models/Event');
const EventCategory = require('../models/EventCategory');
const Organization = require('../models/Organization');
const Registration = require('../models/Registration');
const Booking = require('../models/Booking');
const Refund = require('../models/Refund');
const EventAccount = require('../models/EventAccount');
const transaction = require('../services/transaction');
const { assert, httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');
const { EVENT_STATUSES, canChangeEventStatus, nextEventStatuses } = require('../../lib/eventStatus.cjs');
const { bankSettingsPatch, listBanks } = require('../services/bankService');
const { validateImages } = require('./imageController');
const cancellation = require('../services/cancellationService');
const { parseFinishResult, resultStatusOf } = require('../lib/finishResult');
const { eventContentPatch } = require('../services/eventContentService');
function pick(body, keys) { return Object.fromEntries(keys.filter(key => body[key] !== undefined).map(key => [key, body[key]])); }
function validateDates(dates) {
  const { registrationStart, registrationEnd, raceDate } = dates;
  assert(new Date(registrationStart) < new Date(registrationEnd) && new Date(registrationEnd) <= new Date(raceDate), 400, 'Invalid registration and race dates.');
}
async function createEvent(req, res, next) {
  try {
    const data = { ...pick(req.body, ['slug', 'name', 'dateInfo', 'location', 'organizerId', 'bankAccountInfo', 'bannerUrl', 'logoUrl']), ...eventContentPatch(req.body) };
    assert(data.dateInfo, 400, 'Event dates are required.');
    validateDates(data.dateInfo);
    if (data.bankAccountInfo !== undefined) await listBanks();
    Object.assign(data, bankSettingsPatch(req.body));
    await validateImages(data, req.userId);
    const event = await transaction(async session => {
      {
        const org = await Organization.findOne({ _id: data.organizerId, ownerId: req.userId, status: 'ACTIVE', $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] }).session(session);
        assert(org, 403, 'An active organization owned by you is required.');
      }
      const [event] = await Event.create([{ ...data, createdBy: req.userId, status: 'DRAFT' }], { session });
      const user = await require('../models/User').findById(req.userId).session(session);
      await EventAccount.create([{ eventId: event._id, userId: req.userId, employeeName: user.fullName, accountType: 'EVENT_ADMIN', loginCode: require('crypto').randomBytes(12).toString('hex'), createdBy: req.userId }], { session });
      return event;
    });
    res.status(201).json({ event });
  } catch (error) { next(error); }
}
async function updateEvent(req, res, next) {
  try {
    const data = { ...pick(req.body, ['name', 'dateInfo', 'location', 'bankAccountInfo', 'bannerUrl', 'logoUrl', 'status']), ...eventContentPatch(req.body) };
    const changesBank = data.bankAccountInfo !== undefined || req.body.bankTransferEnabled !== undefined;
    if (changesBank) await listBanks();
    const event = await transaction(async session => {
    const event = await lockOperationalEvent(req.params.eventId, session);
    assert(event, 404, 'Event not found.');
    if (changesBank) Object.assign(data, bankSettingsPatch(req.body, event));
    // Hủy là trạng thái cuối: đổi ngược sẽ gỡ các lệnh chặn check-in, race-kit, kết quả của giải đã hủy.
    assert(event.status !== 'CANCELLED' || data.status === undefined || data.status === 'CANCELLED', 409,
      'Giải đã hủy. Không đổi được trạng thái nữa.', 'EVENT_CANCELLED');
    if (data.status !== undefined) {
      assert(EVENT_STATUSES.includes(data.status), 400, 'Trạng thái giải không hợp lệ.', errorCodes.EVENT_STATUS_INVALID);
      // Chỉ đi theo bảng luật ở src/lib/eventStatus.cjs, ví dụ giải đã kết thúc không mở bán lại được.
      if (!canChangeEventStatus(event.status, data.status)) {
        throw Object.assign(httpError(409, 'Không chuyển được trạng thái giải theo hướng này. Trạng thái có thể vừa được đổi ở nơi khác, hãy tải lại trang.', errorCodes.EVENT_STATUS_INVALID),
          { details: { from: event.status, allowed: nextEventStatuses(event.status) } });
      }
      // Kết thúc là trạng thái cuối: bấm nhầm trước ngày đua sẽ khóa điểm danh, phát kit và duyệt chuyển khoản.
      if (data.status === 'COMPLETED' && event.status !== 'COMPLETED') {
        assert(new Date(data.dateInfo?.raceDate ?? event.dateInfo.raceDate) <= new Date(), 409,
          'Chỉ kết thúc giải sau ngày đua. Muốn ngừng bán vé, hãy chọn "Đóng đăng ký".', errorCodes.EVENT_STATUS_INVALID);
        // Chỉ server mở cửa sổ xử lý sau giải, không kéo dài nó khi chủ giải sửa thông tin sau này.
        if (!event.completedAt) event.completedAt = new Date();
      }
    }
    if (req.body.status === 'REGISTRATION_OPEN' && event.status !== 'REGISTRATION_OPEN') {
      assert(await require('../models/EventCategory').exists({ eventId: event._id, quotaTotal: { $gt: 0 } }), 409, 'Thêm ít nhất một cự ly có số suất trước khi mở đăng ký.');
    }
    await validateImages(data, req.userId, event);
    Object.assign(event, data);
    validateDates(event.dateInfo);
    await event.save({ session });
    return event;
    });
    res.json({ event });
  } catch (error) { next(error); }
}
async function saveCategory(req, res, next) {
  try {
    const category = await transaction(async session => {
      const event = await lockOperationalEvent(req.params.eventId, session);
      assert(event, 404, 'Event not found.');
      const data = pick(req.body, ['code', 'name', 'distance', 'price', 'quotaTotal', 'rules']);
      let category;
      if (req.params.categoryId) {
        category = await EventCategory.findOne({ _id: req.params.categoryId, eventId: event._id }).session(session);
        assert(category, 404, 'Category not found.');
        Object.assign(category, data);
      } else category = new EventCategory({ ...data, eventId: event._id });
      assert(Number.isSafeInteger(category.price) && category.price >= 0, 400, 'Price must be integer VND.');
      assert(Number.isSafeInteger(category.quotaTotal) && category.quotaTotal >= category.quotaHold + category.quotaSold, 409, 'Quota cannot be lower than held and sold tickets.');
      await category.save({ session });
      return category;
    });
    res.status(req.params.categoryId ? 200 : 201).json({ category });
  } catch (error) { next(error); }
}
async function listRunners(req, res, next) {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const filter = { eventId: req.params.eventId };
    const registrations = await Registration.find(filter).populate('categoryId', 'name code distance').sort({ createdAt: -1 }).skip((page - 1) * 50).limit(50).lean();
    res.json({ registrations, total: await Registration.countDocuments(filter), page });
  } catch (error) { next(error); }
}
// Xuất danh sách người chạy cho ban tổ chức (P25). Trả JSON, trang ban tổ chức tự dựng CSV bằng src/lib/csv.js.
// Không chia trang như listRunners, nhưng chặn ở 5.000 dòng để một lần tải không kéo quá nhiều dữ liệu từ Atlas Free.
const EXPORT_LIMIT = 5000;
// Chỉ người còn giữ vé (kể cả vé đang rao bán). Vé đã hủy hay bản đã chuyển nhượng không còn là người chạy của giải:
// xuất ra thì lộ SĐT người không còn vé, làm sai số áo cần chuẩn bị và chiếm chỗ trong giới hạn 5.000 dòng.
const EXPORT_TICKET_STATUSES = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED', 'PENDING_TRANSFER'];
// Kết quả cũ không có status vẫn dùng luật giờ hợp lệ chung với bảng kết quả và trạm tính giờ.
async function exportRunners(req, res, next) {
  try {
    const filter = { eventId: req.params.eventId, status: { $in: EXPORT_TICKET_STATUSES } };
    const [registrations, total] = await Promise.all([
      Registration.find(filter)
        .select('bibNumber status categoryId runnerProfile.fullName runnerProfile.gender runnerProfile.phone logistics.shirtSize logistics.hasCheckedIn logistics.raceKitIssued finishResult.status finishResult.chipTime finishResult.gunTime')
        .populate('categoryId', 'name distance').sort({ bibNumber: 1, _id: 1 }).limit(EXPORT_LIMIT).lean(),
      Registration.countDocuments(filter),
    ]);
    // Chỉ những cột file CSV cần. Không trả email, mã QR hay dữ liệu thanh toán: file tải về dễ bị chuyền tay.
    const rows = registrations.map(item => ({
      bibNumber: item.bibNumber ?? null, fullName: item.runnerProfile.fullName,
      category: item.categoryId?.name ?? null, distance: item.categoryId?.distance ?? null,
      gender: item.runnerProfile.gender ?? null, shirtSize: item.logistics?.shirtSize ?? null, phone: item.runnerProfile.phone,
      status: item.status, checkedIn: Boolean(item.logistics?.hasCheckedIn), kitCollected: Boolean(item.logistics?.raceKitIssued),
      resultStatus: resultStatusOf(item.finishResult),
      chipTime: ['DNF', 'DNS', 'DQ'].includes(resultStatusOf(item.finishResult)) ? null : item.finishResult?.chipTime ?? null,
      gunTime: ['DNF', 'DNS', 'DQ'].includes(resultStatusOf(item.finishResult)) ? null : item.finishResult?.gunTime ?? null,
    }));
    res.json({ rows, total, truncated: total > rows.length });
  } catch (error) { next(error); }
}
// Báo cáo doanh thu theo cự ly (P25). Đọc từ đơn (Booking) chứ không từ vé: vé bán lại trên marketplace không tạo
// đơn mới, nên tiền của chủ giải chỉ là tiền của đơn gốc. Vé hủy lấy từ bảng Refund (P24), mỗi đơn hoàn đúng một lần;
// đơn giữ chỗ rồi hết hạn hoặc tự hủy chưa từng trả tiền nên không tính.
const REVENUE_FIELDS = ['paidCount', 'grossAmount', 'pointsDiscount', 'collectedAmount', 'cancelledCount', 'refundedAmount'];
async function revenueReport(req, res, next) {
  try {
    const eventId = new mongoose.Types.ObjectId(String(req.params.eventId));
    const [categories, paid, refunded] = await Promise.all([
      EventCategory.find({ eventId }).select('code name distance').sort({ distance: -1, code: 1 }).lean(),
      Booking.aggregate([{ $match: { eventId, status: 'PAID' } }, { $group: {
        _id: '$categoryId', paidCount: { $sum: 1 }, grossAmount: { $sum: '$totalAmount' },
        pointsDiscount: { $sum: '$pointsDiscount' }, collectedAmount: { $sum: '$finalAmount' },
      } }]),
      // Refund không lưu cự ly, nên ghép sang đơn gốc để biết vé hủy thuộc cự ly nào.
      Refund.aggregate([{ $match: { eventId } },
        { $lookup: { from: Booking.collection.name, localField: 'bookingId', foreignField: '_id', as: 'booking', pipeline: [{ $project: { categoryId: 1 } }] } },
        { $group: { _id: { $first: '$booking.categoryId' }, cancelledCount: { $sum: 1 }, refundedAmount: { $sum: '$amount' } } }]),
    ]);
    const rows = new Map(categories.map(category => [String(category._id), {
      categoryId: String(category._id), code: category.code, name: category.name, distance: category.distance,
      ...Object.fromEntries(REVENUE_FIELDS.map(field => [field, 0])),
    }]));
    for (const { _id, ...sums } of [...paid, ...refunded]) {
      // Đơn thuộc cự ly không còn tồn tại vẫn được tính (mỗi cự ly như vậy một dòng không có tên, ở cuối), để tổng luôn khớp.
      const key = String(_id);
      if (!rows.has(key)) rows.set(key, { categoryId: _id ? key : null, code: null, name: null, distance: null, ...Object.fromEntries(REVENUE_FIELDS.map(field => [field, 0])) });
      Object.assign(rows.get(key), sums);
    }
    const list = [...rows.values()];
    const totals = Object.fromEntries(REVENUE_FIELDS.map(field => [field, list.reduce((sum, row) => sum + row[field], 0)]));
    res.json({ categories: list, totals });
  } catch (error) { next(error); }
}
async function saveResult(req, res, next) {
  try {
    // Không gửi status thì là FINISHED như trước P25. DNF/DNS ghi đè cả object nên chip time cũ (nếu có) bị xóa.
    const parsed = parseFinishResult(pick(req.body, ['status', 'chipTime', 'gunTime']));
    assert(!parsed.error, 400, parsed.error, errorCodes.RESULT_INVALID);
    const data = parsed.value;
    const registration = await transaction(async session => {
    const event = await lockOperationalEvent(req.params.eventId, session);
    // Giải đã hủy thì không có kết quả để công bố (soát 29-11).
    assert(event.status !== 'CANCELLED', 409, 'Giải đã hủy. Không nhập kết quả được.', 'EVENT_CANCELLED');
    const registration = await Registration.findOneAndUpdate({ _id: req.params.registrationId, eventId: req.params.eventId, status: { $in: ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'] } }, { $set: { finishResult: data, finishLogId: null }, $inc: { finishRevision: 1 } }, { session, new: true, runValidators: true });
    assert(registration, 404, 'Eligible registration not found.');
    return registration;
    });
    res.json({ registration });
  } catch (error) { next(error); }
}
// Nhập kết quả cả giải một lần (P25). rows: [{ bib, chipTime, gunTime, status }], tối đa 2.000 dòng.
// dryRun: chỉ kiểm, trả lỗi theo số dòng (row đếm từ 1), không ghi gì. Ghi thật: kiểm lại từ đầu trong transaction,
// còn một dòng lỗi thì không ghi dòng nào, để ban tổ chức không phải dò xem dòng nào đã vào, dòng nào chưa.
const BULK_RESULT_LIMIT = 2000;
const RESULT_TICKET_STATUSES = ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'];
// BIB thật chỉ vài ký tự. Dài hơn thì báo lỗi ngay và chỉ nhắc lại phần đầu, để danh sách lỗi không phình to.
const BIB_MAX_LENGTH = 40;
// Kiểm cả bảng với các vé đang có của giải. Trả các dòng hợp lệ (kèm vé) và lỗi theo dòng.
function checkBulkRows(rows, tickets) {
  const byBib = new Map(tickets.map(ticket => [ticket.bibNumber, ticket]));
  const firstRow = new Map(), errors = [], ready = [];
  rows.forEach((input, index) => {
    const row = index + 1;
    const raw = input && typeof input === 'object' ? input : {};
    const bib = typeof raw.bib === 'string' ? raw.bib.trim().toUpperCase() : '';
    const fail = (message, extra) => errors.push({ row, bib: bib ? (bib.length > BIB_MAX_LENGTH ? bib.slice(0, BIB_MAX_LENGTH) + '…' : bib) : null, message, ...extra });
    if (!bib) return fail('Thiếu số BIB.');
    if (bib.length > BIB_MAX_LENGTH) return fail(`Số BIB dài quá ${BIB_MAX_LENGTH} ký tự.`);
    // duplicateOf để trang đổi sang số dòng trong ô dán (ô dán có dòng tiêu đề, dòng trống nên hai cách đếm lệch nhau).
    if (firstRow.has(bib)) return fail(`BIB ${bib} trùng với dòng ${firstRow.get(bib)}.`, { duplicateOf: firstRow.get(bib) });
    firstRow.set(bib, row);
    const ticket = byBib.get(bib);
    if (!ticket) return fail(`Không có vé đang hiệu lực mang BIB ${bib} trong giải này.`);
    // Vé rao bán chưa có người mua vẫn ở PENDING_TRANSFER sau ngày chạy. Báo đúng lý do để ban tổ chức biết cách gỡ.
    if (ticket.status === 'PENDING_TRANSFER') return fail(`Vé BIB ${bib} đang rao bán chuyển nhượng. Người chạy cần gỡ tin rao rồi mới nhập kết quả được.`);
    const parsed = parseFinishResult(raw);
    if (parsed.error) return fail(parsed.error);
    ready.push({ ticket, finishResult: parsed.value });
  });
  return { ready, errors };
}
async function bulkSaveResults(req, res, next) {
  try {
    const { rows, dryRun = false } = req.body ?? {};
    // Chỉ nhận true/false: gửi nhầm chuỗi "true" mà bị hiểu là ghi thật thì kết quả vào DB khi người dùng chỉ định kiểm.
    assert(typeof dryRun === 'boolean', 400, 'dryRun phải là true hoặc false.', errorCodes.RESULT_INVALID);
    assert(Array.isArray(rows) && rows.length > 0, 400, 'Cần ít nhất một dòng kết quả.', errorCodes.RESULT_INVALID);
    assert(rows.length <= BULK_RESULT_LIMIT, 400, `Mỗi lần nhập tối đa ${BULK_RESULT_LIMIT.toLocaleString('vi-VN')} dòng. Hãy chia bảng thành nhiều lần.`, errorCodes.RESULT_INVALID);
    const eventId = req.params.eventId;
    // Chỉ vé còn hiệu lực mới có kết quả; vé đã hủy hay đã chuyển nhượng coi như không có BIB đó.
    // Vé đang rao bán được nạp để báo lỗi riêng, không bao giờ được ghi (bulkWrite lọc theo RESULT_TICKET_STATUSES).
    const loadTickets = session => Registration.find({ eventId, status: { $in: [...RESULT_TICKET_STATUSES, 'PENDING_TRANSFER'] }, bibNumber: { $type: 'string' } })
      .select('bibNumber status finishResult').session(session ?? null).lean();
    if (dryRun === true) {
      const event = await Event.findById(eventId).select('status').lean();
      assert(event?.status !== 'CANCELLED', 409, 'Giải đã hủy. Không nhập kết quả được.', 'EVENT_CANCELLED');
      const { ready, errors } = checkBulkRows(rows, await loadTickets());
      return res.json({ dryRun: true, valid: ready.length, replacing: ready.filter(item => item.ticket.finishResult).length, errors });
    }
    const saved = await transaction(async session => {
      const event = await lockOperationalEvent(eventId, session);
      assert(event.status !== 'CANCELLED', 409, 'Giải đã hủy. Không nhập kết quả được.', 'EVENT_CANCELLED');
      // Kiểm lại trong transaction: giữa lúc bấm "Kiểm tra" và "Lưu" có thể có vé vừa bị hủy hay chuyển nhượng.
      const { ready, errors } = checkBulkRows(rows, await loadTickets(session));
      if (errors.length) throw Object.assign(httpError(400, `Có ${errors.length} dòng lỗi. Chưa ghi dòng nào.`, errorCodes.RESULT_INVALID), { details: { errors } });
      const result = await Registration.bulkWrite(ready.map(({ ticket, finishResult }) => ({
        updateOne: { filter: { _id: ticket._id, eventId, status: { $in: RESULT_TICKET_STATUSES } }, update: { $set: { finishResult, finishLogId: null }, $inc: { finishRevision: 1 } } },
      })), { session, ordered: true });
      // lockOperationalEvent đã chặn thao tác khác trên giải, nên số vé khớp phải bằng số dòng; lệch thì hủy cả lần ghi.
      assert(result.matchedCount === ready.length, 409, 'Danh sách vé vừa thay đổi. Hãy bấm Kiểm tra lại.', errorCodes.RESULT_INVALID);
      return ready.length;
    });
    res.json({ dryRun: false, saved });
  } catch (error) { next(error); }
}
// Giải đã hủy: hoàn tiền mọi vé đã trả (P24). Chủ giải gọi qua /api/admin/events/:eventId, Super Admin qua
// /api/admin/platform/events/:eventId. requireEventAdmin chặn Super Admin vận hành giải, nhưng hoàn tiền chỉ trả tiền
// về cho người chạy, nên Super Admin được làm thay khi chủ giải không xử lý.
async function refundAll(req, res, next) {
  try { res.json(await cancellation.refundCancelledEvent(req.params.eventId, req.userId)); } catch (error) { next(error); }
}
async function refundSummary(req, res, next) {
  try { res.json(await cancellation.refundSummary(req.params.eventId)); } catch (error) { next(error); }
}
module.exports = { createEvent, updateEvent, saveCategory, listRunners, exportRunners, revenueReport, saveResult, bulkSaveResults, refundAll, refundSummary };

