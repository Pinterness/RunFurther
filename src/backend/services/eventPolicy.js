const Event = require('../models/Event');
const { assert } = require('../lib/errors');
const availableEvent = { 'moderation.state': { $nin: ['HIDDEN', 'SUSPENDED'] } };
async function lockOperationalEvent(eventId, session) {
  const event = await Event.findOneAndUpdate({ _id: eventId, ...availableEvent }, { $inc: { activityRevision: 1 } }, { session, new: true });
  // Có mã riêng để biên nhận SePay bị giữ lại ghi đúng lý do, thay cho ORDER_UNAVAILABLE chung chung.
  assert(event, 409, 'Giải đã bị ẩn hoặc tạm ngừng. Không thể tiếp tục giao dịch hay vận hành.', 'EVENT_UNAVAILABLE');
  return event;
}
module.exports = { availableEvent, lockOperationalEvent };
