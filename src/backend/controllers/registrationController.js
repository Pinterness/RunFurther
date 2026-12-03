const mongoose = require("mongoose");
const Registration = require("../models/Registration");
const Booking = require("../models/Booking");
const Event = require("../models/Event");
const EventCategory = require("../models/EventCategory");
const { availableEvent } = require("../services/eventPolicy");
const Refund = require("../models/Refund");
const { cancelDeadline } = require("../services/cancellationService");
function timeSeconds(value) { return value.split(':').reduce((total, part) => total * 60 + Number(part), 0); }

/**
 * Gắn receiptAvailable cho từng vé (P26) và che dữ liệu thanh toán không thuộc người xem. Vé mua lại trên marketplace
 * đổi chủ sang người mua, nhưng đơn gốc vẫn của người bán: biên lai chỉ có khi đơn gốc đã trả là của chính người xem,
 * và mã giao dịch ngân hàng của người bán bị bỏ. Giữ paidAmount vì trang marketplace dùng nó tính giá bán lại tối đa.
 * @param {object[]} registrations Vé dạng lean, sửa tại chỗ.
 * @param {string} userId Người đang xem.
 * @returns {Promise<void>}
 */
async function markReceipts(registrations, userId) {
  const bookingIds = registrations.map((item) => item.payment?.bookingId).filter(Boolean);
  const ownPaid = new Set((await Booking.distinct("_id", { _id: { $in: bookingIds }, userId, status: "PAID" })).map(String));
  for (const item of registrations) {
    item.receiptAvailable = ownPaid.has(String(item.payment?.bookingId));
    if (!item.receiptAvailable && item.payment) delete item.payment.transactionId;
  }
}

/**
 * Gắn hạn tự hủy (P24) cho từng vé và số tiền đã hoàn cho vé đã hủy mà chính người xem nhận tiền.
 * @param {object[]} registrations Vé dạng lean đã populate eventId (cần dateInfo), sửa tại chỗ.
 * @param {string} userId Người đang xem.
 * @returns {Promise<void>}
 */
async function markRefunds(registrations, userId) {
  const cancelled = registrations.filter((item) => item.status === "CANCELLED").map((item) => item._id);
  const refunds = cancelled.length ? await Refund.find({ registrationId: { $in: cancelled }, recipientId: userId })
    .select("registrationId amount lockedAmount reason createdAt").lean() : [];
  const byTicket = new Map(refunds.map((refund) => [String(refund.registrationId), refund]));
  for (const item of registrations) {
    if (item.eventId?.dateInfo?.raceDate) item.cancelDeadline = cancelDeadline(item.eventId);
    const refund = byTicket.get(String(item._id));
    if (refund) item.refund = { amount: refund.amount, lockedAmount: refund.lockedAmount, reason: refund.reason, refundedAt: refund.createdAt };
  }
}

async function listMyRegistrations(req, res, next) {
  try {
    const registrations = await Registration.find({ userId: req.userId })
      .populate(
        "eventId",
        "name slug dateInfo location status bannerUrl logoUrl",
      )
      .populate("categoryId", "name code distance")
      .sort({ createdAt: -1 })
      .lean();
    await markReceipts(registrations, req.userId);
    await markRefunds(registrations, req.userId);

    return res.status(200).json({ registrations });
  } catch (error) {
    return next(error);
  }
}

async function getRegistrationById(req, res, next) {
  try {
    // Tìm theo cả mã vé lẫn chủ vé: vé của người khác và vé không tồn tại cùng trả 404, để người lạ không dò được mã
    // vé nào có thật. Có status của giải để trang chứng nhận không cấp chứng nhận cho giải đã hủy.
    const registration = await Registration.findOne({ _id: req.params.registrationId, userId: req.userId })
      .populate("eventId", "name slug dateInfo location status")
      .populate("categoryId", "name code distance")
      .lean();

    if (!registration) {
      return res.status(404).json({ message: "Không tìm thấy vé này trong tài khoản của bạn." });
    }
    await markReceipts([registration], req.userId);

    return res.status(200).json({ registration });
  } catch (error) {
    return next(error);
  }
}

async function getMyAchievements(req, res, next) {
  try {
    const registrations = await Registration.find({
      userId: req.userId,
      status: { $in: ["CONFIRMED", "CHECKED_IN", "KIT_COLLECTED"] },
    })
      .populate("eventId", "name slug dateInfo location")
      .populate("categoryId", "name code distance")
      .sort({ "eventId.dateInfo.raceDate": -1 })
      .lean();
    // history trả nguyên vé, nên cũng che mã giao dịch của người bán ở vé mua lại như /me và /:id.
    await markReceipts(registrations, req.userId);

    let totalKm = 0;
    let completedRaces = 0;
    const personalBests = {};

    registrations.forEach((reg) => {
      if (!reg.finishResult?.chipTime || !/^[0-9]+:[0-5][0-9]:[0-5][0-9]$/.test(reg.finishResult.chipTime)) return;
      const distance = reg.categoryId?.distance || 0;
      totalKm += distance;
      completedRaces += 1;

      if (reg.finishResult?.chipTime) {
        const catCode = reg.categoryId?.code || `${distance}K`;
        if (
          !personalBests[catCode] ||
          timeSeconds(reg.finishResult.chipTime) < timeSeconds(personalBests[catCode])
        ) {
          personalBests[catCode] = reg.finishResult.chipTime;
        }
      }
    });

    return res.status(200).json({
      achievements: {
        totalKm,
        totalRaces: registrations.length,
        completedRaces,
        personalBests,
        history: registrations,
      },
    });
  } catch (error) {
    return next(error);
  }
}

const LOOKUP_LIMIT = 10;
// Vé đã hủy hoặc đã chuyển cho người khác không còn là vé của người tra cứu, nên không hiện.
const LOOKUP_STATUSES = ["CONFIRMED", "CHECKED_IN", "KIT_COLLECTED", "PENDING_TRANSFER"];

// Che họ tên cho trang tra cứu công khai: giữ nguyên tên gọi (chữ cuối), các chữ trước chỉ còn chữ cái đầu.
// "Trần Thị Bích Ngọc" thành "T. T. B. Ngọc", đủ để chủ vé nhận ra mình. Tên một chữ hoặc viết liền thì chỉ còn chữ cái
// đầu ("Madonna" thành "M…"). Gộp dấu (NFC) trước khi tách, và lấy "chữ cái đầu" theo cụm ký tự người đọc thấy là
// một chữ (grapheme), để không cắt rời dấu hay emoji.
// Lưu ý (soát bảo mật P22): che tên chỉ là một lớp. Ai biết SĐT vẫn thấy giải và BIB; có BIB thì trang kết quả công
// khai của giải hiện họ tên đầy đủ của người đã có kết quả. Nhóm đã chấp nhận rủi ro này để giữ tra cứu một ô nhập.
const graphemes = new Intl.Segmenter('vi', { granularity: 'grapheme' });
const firstLetter = word => graphemes.segment(word)[Symbol.iterator]().next().value?.segment ?? '';
function maskFullName(fullName = '') {
  const words = String(fullName).normalize('NFC').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  if (words.length === 1) return `${firstLetter(words[0])}…`;
  return [...words.slice(0, -1).map(word => `${firstLetter(word)}.`), words.at(-1)].join(' ');
}

// Ai cũng gọi được API tra cứu, nên chỉ trả các trường dưới đây; không có qrToken, SĐT, email hay mã đăng ký.
function publicLookupTicket(registration) {
  return {
    fullName: maskFullName(registration.runnerProfile?.fullName),
    eventName: registration.eventId?.name,
    category: registration.categoryId?.name,
    distance: registration.categoryId?.distance,
    bibNumber: registration.bibNumber,
    status: registration.status,
    raceKitIssued: Boolean(registration.logistics?.raceKitIssued),
  };
}

async function lookupTicket(req, res, next) {
  try {
    const { query, eventId } = req.query;
    if (typeof query !== 'string' || !query.trim() || query.length > 120) {
      return res.status(400).json({ message: "Nhập BIB, email hoặc số điện thoại đăng ký (tối đa 120 ký tự)." });
    }

    const trimmed = query.trim();
    const filter = {
      status: { $in: LOOKUP_STATUSES },
      $or: [
        // Không tra bằng qrToken: mã QR chỉ để nhân sự quét ở cổng (đã có route staff riêng).
        { bibNumber: trimmed.toUpperCase() },
        { "runnerProfile.phone": trimmed },
        { "runnerProfile.email": trimmed.toLowerCase() },
      ],
    };

    if (eventId !== undefined) {
      // Chỉ nhận đúng chuỗi 24 ký tự hex; isValidObjectId còn nhận mọi chuỗi 12 ký tự nên không dùng.
      if (typeof eventId !== 'string' || !mongoose.isObjectIdOrHexString(eventId)) {
        return res.status(400).json({ message: "Mã giải không hợp lệ." });
      }
      filter.eventId = eventId;
    }

    // Giải đang bị ẩn hoặc tạm ngừng không lộ ra qua tra cứu công khai.
    const hiddenEvents = await Event.find({ $nor: [availableEvent] }).distinct("_id");
    if (hiddenEvents.length) filter.eventId = filter.eventId ? { $eq: filter.eventId, $nin: hiddenEvents } : { $nin: hiddenEvents };

    // Một SĐT hoặc email có thể đứng tên nhiều vé (mua cho nhiều giải), nên trả danh sách, vé mới nhất trước.
    const registrations = await Registration.find(filter)
      .sort({ createdAt: -1 })
      .limit(LOOKUP_LIMIT)
      .populate("eventId", "name")
      .populate("categoryId", "name distance")
      .lean();

    if (!registrations.length) {
      return res
        .status(404)
        .json({ message: "Không tìm thấy thông tin đăng ký phù hợp." });
    }

    return res.status(200).json({ tickets: registrations.map(publicLookupTicket) });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  listMyRegistrations,
  getRegistrationById,
  getMyAchievements,
  lookupTicket,
};
