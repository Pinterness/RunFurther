const mongoose = require('mongoose');
const { words, searchConditions, relevance } = require('../services/eventSearch');
const { availableEvent } = require('../services/eventPolicy');
const Event = require("../models/Event");
const EventCategory = require("../models/EventCategory");
const Registration = require('./../models/Registration');
const { assert, escapeRegex } = require('../lib/errors');
const { optionalObjectId, optionalEnum } = require('../lib/queryParams');

const PUBLIC_EVENT_STATUSES = [
  "PUBLISHED",
  "REGISTRATION_OPEN",
  "REGISTRATION_CLOSED",
  "COMPLETED",
];

function parsePositiveInteger(value, fallback, maximum) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, maximum);
}

async function listEvents(req, res, next) {
  try {
    const page = parsePositiveInteger(
      req.query.page,
      1,
      Number.MAX_SAFE_INTEGER,
    );
    const limit = parsePositiveInteger(req.query.limit, 20, 100);
    const filter = { ...availableEvent, status: { $in: PUBLIC_EVENT_STATUSES } };
    assert(req.query.upcoming === undefined || ['true', 'false'].includes(req.query.upcoming), 400, 'Invalid upcoming filter.');
    if (req.query.upcoming === 'true') {
      filter['dateInfo.raceDate'] = { $gte: new Date() };
      filter.status = { $in: PUBLIC_EVENT_STATUSES.filter(status => status !== 'COMPLETED') };
    }
    const conditions = [...searchConditions(req.query.search), ...searchConditions(req.query.city, ['location.city'])];
    if (conditions.length) filter.$and = conditions;
    const order = req.query.sort || (words(req.query.search).length ? 'relevance' : 'date');
    assert(['relevance','date','newest'].includes(order), 400, 'Invalid sort.');
    if (req.query.distanceMin !== undefined || req.query.distanceMax !== undefined) {
      const range = {};
      for (const [key, operator] of [['distanceMin','$gte'],['distanceMax','$lt']]) {
        if (req.query[key] !== undefined && req.query[key] !== '') {
          const value = Number(req.query[key]);
          assert(Number.isFinite(value) && value >= 0, 400, 'Invalid distance range.');
          range[operator] = value;
        }
      }
      assert(range.$lt === undefined || range.$gte === undefined || range.$lt > range.$gte, 400, 'Invalid distance range.');
      filter._id = { $in: await EventCategory.distinct('eventId', { distance: range }) };
    }
    if (req.query.distance) {
      const distance = Number(req.query.distance);
      assert(Number.isFinite(distance) && distance >= 0, 400, 'Invalid distance.');
      filter._id = { $in: await EventCategory.distinct('eventId', { distance }) };
    }

    const sort = order === 'newest' ? {createdAt:-1,_id:1} : order === 'relevance' && words(req.query.search).length ? {searchScore:-1,'dateInfo.raceDate':1,_id:1} : {'dateInfo.raceDate':1,_id:1};
    const [result] = await Event.aggregate([
      {$match:filter},
      ...(order === 'relevance' && words(req.query.search).length ? [{$addFields:{searchScore:relevance(req.query.search)}}] : []),
      {$facet:{events:[{$sort:sort},{$skip:(page-1)*limit},{$limit:limit},{$project:{slug:1,name:1,status:1,dateInfo:1,location:1,createdAt:1,bannerUrl:1,logoUrl:1}}], count:[{$count:'total'}]}},
    ]);
    const events=result.events, total=result.count[0]?.total || 0;

    const categories = events.length ? await EventCategory.find({ eventId: { $in: events.map(event => event._id) } })
      .select('eventId code price quotaSold quotaTotal').lean() : [];
    const byEvent = new Map();
    for (const category of categories) {
      const key = String(category.eventId);
      if (!byEvent.has(key)) byEvent.set(key, []);
      byEvent.get(key).push(category);
    }
    for (const event of events) {
      const items = byEvent.get(String(event._id)) || [];
      event.categories = items.map(category => category.code);
      event.price = items.length ? Math.min(...items.map(category => category.price)) : null;
      event.quota = items.reduce((sum, category) => sum + category.quotaSold, 0);
      event.quotaTotal = items.reduce((sum, category) => sum + category.quotaTotal, 0);
    }
    return res.status(200).json({
      events,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return next(error);
  }
}

async function getEventBySlug(req, res, next) {
  try {
    const slug = req.params.slug.trim().toLowerCase();
    const event = await Event.findOne({
      slug,
      ...availableEvent, status: { $in: PUBLIC_EVENT_STATUSES },
    }).lean();

    if (!event) {
      return res.status(404).json({ message: "Event not found." });
    }

    const categories = await EventCategory.find({ eventId: event._id }).sort({ distance: 1 }).lean();
    // Only the owner can inspect the saved account while transfers are disabled.
    if (event.bankTransferEnabled === false) delete event.bankAccountInfo;
    return res.status(200).json({ event: { ...event, categories } });
  } catch (error) {
    return next(error);
  }
}

async function listEventCategories(req, res, next) {
  try {
    const slug = req.params.slug.trim().toLowerCase();
    const event = await Event.findOne({
      slug,
      ...availableEvent, status: { $in: PUBLIC_EVENT_STATUSES },
    })
      .select("_id slug name status bannerUrl logoUrl dateInfo.raceDate")
      .lean();

    if (!event) {
      return res.status(404).json({ message: "Event not found." });
    }

    const categories = await EventCategory.find({ eventId: event._id })
      .select("code name distance price quotaTotal quotaSold quotaHold rules")
      .sort({ distance: 1 })
      .lean();

    return res.status(200).json({ event, categories });
  } catch (error) {
    return next(error);
  }
}

async function listResults(req, res, next) {
  try {
    const event = await Event.findOne({ slug: req.params.slug, ...availableEvent, status: { $in: PUBLIC_EVENT_STATUSES } }).lean();
    assert(event, 404, 'Event not found.');
    const filter = { eventId: event._id, status: { $in: ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'] }, 'finishResult.chipTime': { $regex: '^\\d{1,3}:[0-5]\\d:[0-5]\\d$' } };
    const categoryId = optionalObjectId(req.query.categoryId, 'Cự ly');
    // Chữ có dấu gõ kiểu tổ hợp (NFD) vẫn là "Nữ": chuẩn hóa về NFC trước khi so.
    const gender = optionalEnum(typeof req.query.gender === 'string' ? req.query.gender.normalize('NFC') : req.query.gender, ['Nam', 'Nữ', 'Khác'], 'Giới tính');
    // aggregate không tự ép kiểu như find, nên đổi chuỗi id sang ObjectId.
    if (categoryId) filter.categoryId = new mongoose.Types.ObjectId(categoryId);
    if (gender) filter['runnerProfile.gender'] = gender;
    const page = parsePositiveInteger(req.query.page, 1, 100000);
    const limit = parsePositiveInteger(req.query.limit, 20, 100);
    // Cự ly dài đứng trước; trong mỗi cự ly xếp theo hạng.
    const categories = await EventCategory.find({ eventId: event._id }).select('name code distance').sort({ distance: -1, code: 1 }).lean();
    const search = typeof req.query.search === 'string' ? escapeRegex(req.query.search.trim().slice(0, 120)) : '';
    // chipTime đã được lọc đúng dạng H:MM:SS ở $match, nên tách ra giây an toàn.
    const part = index => ({ $toInt: { $arrayElemAt: [{ $split: ['$finishResult.chipTime', ':'] }, index] } });
    const [facet] = await Registration.aggregate([
      { $match: filter },
      { $addFields: { chipSeconds: { $add: [{ $multiply: [part(0), 3600] }, { $multiply: [part(1), 60] }, part(2)] } } },
      // Hạng tính trong từng cự ly (và trong giới tính nếu đang lọc), trước khi tìm kiếm và phân trang,
      // để người về nhất 5K và người về nhất 21K đều hạng 1, và tìm tên không làm đổi hạng.
      { $setWindowFields: { partitionBy: '$categoryId', sortBy: { chipSeconds: 1, _id: 1 }, output: { rank: { $sum: 1, window: { documents: ['unbounded', 'current'] } } } } },
      ...(search ? [{ $match: { $or: [
        { 'runnerProfile.fullName': { $regex: search, $options: 'i' } }, { bibNumber: { $regex: search, $options: 'i' } },
      ] } }] : []),
      // Vé thuộc cự ly không còn tồn tại xuống cuối bảng; thêm categoryId và _id để thứ tự giữa các trang ổn định.
      { $addFields: { categoryOrder: { $let: { vars: { index: { $indexOfArray: [categories.map(category => category._id), '$categoryId'] } },
        in: { $cond: [{ $lt: ['$$index', 0] }, categories.length, '$$index'] } } } } },
      { $sort: { categoryOrder: 1, categoryId: 1, rank: 1, _id: 1 } },
      { $facet: {
        rows: [{ $skip: (page - 1) * limit }, { $limit: limit },
          { $project: { rank: 1, bibNumber: 1, categoryId: 1, fullName: '$runnerProfile.fullName', gender: '$runnerProfile.gender', chipTime: '$finishResult.chipTime', gunTime: '$finishResult.gunTime' } }],
        total: [{ $count: 'count' }],
      } },
    // Lúc plan cache còn trống, planner có thể chọn index status_1 và quét vé của mọi giải (soát chuyên gia P23).
    ]).hint({ eventId: 1, categoryId: 1 });
    const byId = new Map(categories.map(category => [String(category._id), category]));
    const results = facet.rows.map(({ categoryId, _id, ...row }) => ({ ...row, category: byId.get(String(categoryId)) || null }));
    const total = facet.total[0]?.count || 0;
    res.json({ results, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
}
module.exports = { listEvents, getEventBySlug, listEventCategories, listResults };
