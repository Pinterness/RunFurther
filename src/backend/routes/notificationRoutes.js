const router = require('express').Router();
const mongoose = require('mongoose');
const { verifyUserToken } = require('../middlewares/authMiddleware');
const Payment = require('../models/PaymentRequest');
const Application = require('../models/OrganizerApplication');
const Registration = require('../models/Registration');
const Event = require('../models/Event');
const Moderation = require('../models/EventModeration');
const Volunteer = require('../models/VolunteerApplication');
const EventAccount = require('../models/EventAccount');
const Conversation = require('../models/Conversation');
const { quotaAlerts } = require('../services/quotaService');
const Refund = require('../models/Refund');
const SepayReceipt = require('../models/SepayReceipt');
const schema = new mongoose.Schema({ userId: { type: mongoose.Schema.Types.ObjectId, required: true }, key: { type: String, required: true }, readAt: Date });
schema.index({ userId: 1, key: 1 }, { unique: true });
const Receipt = mongoose.models.NotificationReceipt || mongoose.model('NotificationReceipt', schema);
// "50.000đ · NAPK7M2Q9XA": the transfer code lets payers and admins match the request to a bank statement.
const amountWithCode = (payment) =>
  [`${payment.amount.toLocaleString('vi-VN')}đ`, payment.transferCode].filter(Boolean).join(' · ');
async function feed(userId, systemRole) {
  const [payments, application, tickets, events, unreadChats] = await Promise.all([
    Payment.find({ userId }).sort({ updatedAt: -1 }).limit(20).lean(), Application.findOne({ userId }).lean(),
    Registration.find({ userId }).sort({ createdAt: -1 }).limit(10).lean(), Event.distinct('_id', { createdBy: userId }),
    Conversation.find({ unreadBy: userId, status: { $in: ['ACTIVE', 'REQUEST'] } })
      .sort({ lastMessageAt: -1 }).limit(12).select('lastSeq lastMessageAt status').lean(),
  ]);
  const history = await Moderation.find({ eventId: { $in: events } }).populate('eventId', 'name').sort({ createdAt: -1 }).limit(10).lean();
  const labels = { PENDING: 'đang chờ duyệt', APPROVED: 'đã được duyệt', REJECTED: 'đã bị từ chối' };
  // Yêu cầu bị đóng mà không có người duyệt (người dùng hủy giữ chỗ, đơn đã trả bằng ví, tiền đã cộng ví) không phải "bị từ chối".
  const statusLabel = p => (p.status === 'REJECTED' && !p.reviewedBy ? 'đã đóng' : labels[p.status]);
  const items = payments.map(p => ({ key: `payment:${p._id}:${p.status}`, title: `${p.kind === 'TOPUP' ? 'Nạp ví' : 'Thanh toán vé'} ${statusLabel(p)}`, detail: p.reviewNote || amountWithCode(p), href: p.kind === 'TOPUP' ? '/account/wallet' : '/account', at: p.updatedAt }));
  for (const chat of unreadChats) items.push({
    key: `chat:${chat._id}:${chat.lastSeq}`,
    title: chat.status === 'REQUEST' ? 'Lời mời nhắn tin' : 'Tin nhắn mới',
    detail: chat.status === 'REQUEST' ? 'Mở lời mời để trả lời.' : 'Mở cuộc trò chuyện.',
    href: `/messages?c=${chat._id}`, at: chat.lastMessageAt,
  });
  if (application) items.push({ key: `organizer:${application._id}:${application.updatedAt.toISOString()}`, title: `Quyền tổ chức ${labels[application.status]}`, detail: application.reviewNote || application.organizationName, href: '/organizer', at: application.updatedAt });
  // P24: tiền hoàn của vé bị hủy và khoản chuyển khoản thừa đã được chủ giải cộng vào ví của người xem.
  const [refunds, credited] = await Promise.all([
    Refund.find({ recipientId: userId }).populate('eventId', 'name').sort({ createdAt: -1 }).limit(10).lean(),
    SepayReceipt.find({ kind: 'BOOKING', status: 'CREDITED', creditedTo: userId }).sort({ creditedAt: -1 }).limit(10).lean(),
  ]);
  const lockedNote = (locked) => (locked > 0 ? `, trong đó ${locked.toLocaleString('vi-VN')}đ chỉ dùng mua vé` : '');
  for (const r of refunds) items.push({ key: `refund:${r._id}`, title: r.reason === 'EVENT_CANCELLED' ? 'Giải đã hủy: đã hoàn tiền vé' : 'Đã hoàn tiền vé bạn hủy', detail: `${r.amount.toLocaleString('vi-VN')}đ vào ví${lockedNote(r.lockedAmount)} · ${r.eventId?.name || 'Giải chạy'}`, href: '/account/wallet', at: r.createdAt });
  for (const r of credited) items.push({ key: `sepay-excess:${r._id}`, title: 'Đã hoàn khoản chuyển khoản thừa', detail: `${r.amount.toLocaleString('vi-VN')}đ vào ví${lockedNote(r.amount)} · đơn ${r.transferCode}`, href: '/account/wallet', at: r.creditedAt || r.updatedAt });
  // Vé đã hủy không còn là "vé của bạn"; tiền hoàn của nó có mục riêng ở trên.
  for (const ticket of tickets.filter(t => t.status !== 'CANCELLED')) items.push({ key: `ticket:${ticket._id}`, title: `Vé của bạn: ${ticket.bibNumber}`, detail: 'Xem thông tin vé trong tài khoản.', href: '/account', at: ticket.updatedAt || ticket.createdAt });
  for (const h of history) items.push({ key: `moderation:${h._id}`, title: `${h.eventId?.name || 'Giải chạy'}: ${h.action === 'ACTIVE' ? 'đã khôi phục' : h.action === 'HIDDEN' ? 'đã ẩn' : 'đã tạm ngừng'}`, detail: h.reason, href: '/organizer', at: h.createdAt });
  const ownVolunteers = await Volunteer.find({ userId }).populate('eventId', 'name').sort({ updatedAt: -1 }).limit(10).lean();
  for (const a of ownVolunteers) items.push({ key: `volunteer:${a._id}:${a.status}`, title: `Đơn tình nguyện viên ${labels[a.status]}`, detail: [a.eventId?.name || 'Giải chạy', a.reviewNote].filter(Boolean).join(' · '), href: '/account#volunteers', at: a.updatedAt });
  if (systemRole !== 'SUPER_ADMIN') {
    const assignments = await EventAccount.find({ userId, accountType: { $ne: 'EVENT_ADMIN' } }).select('eventId status assignment updatedAt').populate('eventId', 'name slug').sort({ updatedAt: -1 }).limit(10).lean();
    for (const a of assignments) if (a.eventId) items.push({ key: `staff-assignment:${a._id}:${a.updatedAt.toISOString()}`, title: a.status === 'ACTIVE' ? 'Phân công nhân sự đã cập nhật' : 'Quyền nhân sự đã được thu hồi', detail: [a.eventId.name, a.assignment?.locationName].filter(Boolean).join(' · '), href: a.status === 'ACTIVE' ? `/events/${a.eventId.slug}/staff` : '/account#volunteers', at: a.updatedAt });
  }
  if (systemRole !== 'SUPER_ADMIN' && events.length) {
    const owned = await EventAccount.distinct('eventId', { eventId: { $in: events }, userId, accountType: 'EVENT_ADMIN', status: 'ACTIVE' });
    const pendingVolunteers = await Volunteer.find({ eventId: { $in: owned }, status: 'PENDING' }).populate('eventId', 'name').sort({ createdAt: -1 }).limit(10).lean();
    for (const a of pendingVolunteers) items.push({ key: `volunteer-review:${a._id}`, title: 'Đơn tình nguyện viên chờ duyệt', detail: a.eventId?.name || 'Giải chạy', href: `/organizer/events/${a.eventId._id}#volunteers`, at: a.createdAt });
  }
  if (systemRole === 'SUPER_ADMIN') {
    const [applications, topups] = await Promise.all([Application.find({ status: 'PENDING' }).sort({ updatedAt: -1 }).limit(10).lean(), Payment.find({ kind: 'TOPUP', status: 'PENDING' }).sort({ createdAt: -1 }).limit(10).lean()]);
    for (const a of applications) items.push({ key: `review:${a._id}:${a.updatedAt.toISOString()}`, title: 'Đơn tổ chức chờ xét duyệt', detail: a.organizationName, href: '/admin', at: a.updatedAt });
    for (const p of topups) items.push({ key: `topup-review:${p._id}`, title: 'Nạp ví chờ đối soát', detail: amountWithCode(p), href: '/admin', at: p.createdAt });
    // Cảnh báo hạn mức (dung lượng Atlas, lượt AI hôm nay) ở 70% và 90%. quotaAlerts tự bỏ đồng hồ lỗi, nên chuông không hỏng vì nó.
    items.push(...(await quotaAlerts()));
  }
  return items.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 30);
}
router.use(verifyUserToken);
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/', async (req, res, next) => {
  try {
    const items = await feed(req.userId, req.currentUser.systemRole);
    const read = new Set((await Receipt.find({ userId: req.userId, key: { $in: items.map(i => i.key) } }).lean()).map(i => i.key));
    res.json({ notifications: items.map(i => ({ ...i, read: read.has(i.key) })) });
  } catch (error) { next(error); }
});
router.post('/read', async (req, res, next) => {
  try {
    const items = await feed(req.userId, req.currentUser.systemRole);
    const keys = new Set(Array.isArray(req.body.keys) ? req.body.keys.slice(0, 30) : []);
    const operations = items.filter(i => keys.has(i.key)).map(i => ({ updateOne: { filter: { userId: req.userId, key: i.key }, update: { $set: { readAt: new Date() } }, upsert: true } }));
    if (operations.length) await Receipt.bulkWrite(operations);
    res.json({ success: true });
  } catch (error) { next(error); }
});
module.exports = router;
