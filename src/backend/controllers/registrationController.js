const mongoose = require("mongoose");
const Registration = require("../models/Registration");
const Event = require("../models/Event");
const EventCategory = require("../models/EventCategory");
function timeSeconds(value) { return value.split(':').reduce((total, part) => total * 60 + Number(part), 0); }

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

    return res.status(200).json({ registrations });
  } catch (error) {
    return next(error);
  }
}

async function getRegistrationById(req, res, next) {
  try {
    const registration = await Registration.findById(req.params.registrationId)
      .populate("eventId", "name slug dateInfo location")
      .populate("categoryId", "name code distance")
      .lean();

    if (!registration) {
      return res.status(404).json({ message: "Registration not found." });
    }

    if (registration.userId.toString() !== req.userId.toString()) {
      return res.status(403).json({ message: "Forbidden." });
    }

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

// Che họ tên cho trang tra cứu công khai: giữ nguyên tên gọi (chữ cuối), các chữ trước chỉ còn chữ cái đầu.
// "Trần Thị Bích Ngọc" thành "T. T. B. Ngọc": đủ để chủ vé nhận ra, người lạ nhập thử SĐT không biết họ tên đầy đủ.
function maskFullName(fullName = '') {
  const words = String(fullName).trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words[0] || '';
  return [...words.slice(0, -1).map(word => `${Array.from(word)[0]}.`), words.at(-1)].join(' ');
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
      $or: [
        { bibNumber: trimmed.toUpperCase() },
        { qrToken: trimmed },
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
