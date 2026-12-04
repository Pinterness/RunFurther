const mongoose = require('mongoose');
const { words, searchConditions, relevance, singleParam, categoryConditions, monthRange, cityKey, matchingCityNames, phaseFilter, categoryMatches } = require('../services/eventSearch');
const { distanceLabel } = require('../../lib/eventFilterOptions.cjs');
const { availableEvent } = require('../services/eventPolicy');
const Event = require("../models/Event");
const EventCategory = require("../models/EventCategory");
const Registration = require('./../models/Registration');
const { assert, escapeRegex } = require('../lib/errors');
const { optionalObjectId, optionalEnum } = require('../lib/queryParams');
const { RESULT_TIME, finishedResultFilter } = require('../lib/finishResult');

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

// GET /api/events/cities: các thành phố đang có giải công khai, gộp cách viết khác nhau, kèm số giải. Mặc định chỉ đếm
// giải chưa diễn ra, giống danh sách giải; ?finished=include đếm cả giải đã xong.
async function listCities(req, res, next) {
  try {
    const finished = singleParam(req.query, 'finished');
    assert(finished === undefined || finished === 'include', 400, 'Tham số finished không hợp lệ.', 'INVALID_QUERY');
    const filter = { ...availableEvent, status: { $in: PUBLIC_EVENT_STATUSES } };
    if (finished !== 'include') {
      filter['dateInfo.raceDate'] = { $gt: new Date() };
      filter.status = { $in: PUBLIC_EVENT_STATUSES.filter(status => status !== 'COMPLETED') };
    }
    const rows = await Event.aggregate([{ $match: filter }, { $group: { _id: '$location.city', count: { $sum: 1 } } }]);
    const groups = new Map();
    for (const { _id: name, count } of rows) {
      const key = cityKey(name);
      if (!key) continue;
      const group = groups.get(key) || { count: 0, spellings: [] };
      group.count += count;
      group.spellings.push({ name, count });
      groups.set(key, group);
    }
    // Tên hiển thị: cách viết nhiều giải dùng nhất; bằng nhau thì lấy tên dài hơn (đầy đủ hơn, ví dụ có "TP.").
    const cities = [...groups.values()].map(({ count, spellings }) => ({
      name: spellings.sort((a, b) => b.count - a.count || b.name.length - a.name.length)[0].name, count,
    })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));
    res.json({ cities });
  } catch (error) { next(error); }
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
    const now = new Date();
    const hasKeyword = words(req.query.search).length > 0;
    const finished = singleParam(req.query, 'finished');
    assert(finished === undefined || finished === 'include', 400, 'Tham số finished không hợp lệ.', 'INVALID_QUERY');
    // Mặc định (không từ khóa) chỉ hiện giải chưa diễn ra (P31, L1). Có từ khóa thì tìm cả giải đã xong, vì người dùng có
    // thể đang tìm để xem kết quả. ?upcoming=false giữ nghĩa cũ: hiện tất cả.
    // Chọn giai đoạn đăng ký thì chính giai đoạn đó quyết định có giải đã xong hay không (chip "Đã diễn ra").
    const phase = phaseFilter(req.query, now);
    if (phase) (filter.$and ||= []).push(phase);
    const upcomingOnly = req.query.upcoming === 'true' || (req.query.upcoming !== 'false' && !hasKeyword && finished !== 'include' && !phase);
    if (upcomingOnly) {
      // Cùng một luật "đã xong" với registrationPhase: raceDate <= now là đã diễn ra.
      filter['dateInfo.raceDate'] = { $gt: now };
      filter.status = { $in: PUBLIC_EVENT_STATUSES.filter(status => status !== 'COMPLETED') };
    }
    const conditions = searchConditions(req.query.search);
    if (conditions.length) (filter.$and ||= []).push(...conditions);
    // Thành phố so theo khóa chuẩn hóa ("HCM" khớp "TP. Hồ Chí Minh"), rồi lọc bằng đúng các tên gốc trong DB (L4).
    const city = singleParam(req.query, 'city');
    if (city !== undefined) {
      const names = matchingCityNames(city, await Event.distinct('location.city', { ...availableEvent, status: { $in: PUBLIC_EVENT_STATUSES } }));
      if (names) (filter.$and ||= []).push({ 'location.city': { $in: names } });
    }
    // Form cũ luôn gửi sort=relevance; không có từ khóa thì "phù hợp nhất" vô nghĩa nên sắp theo ngày.
    const requested = singleParam(req.query, 'sort');
    const order = requested === 'relevance' && !hasKeyword ? 'date' : requested || (hasKeyword ? 'relevance' : 'date');
    assert(['relevance','date','newest'].includes(order), 400, 'Invalid sort.');
    // Cự ly và giá phải khớp trên cùng một cự ly, nên gộp vào một lần distinct (P31).
    const categoryFilter = categoryConditions(req.query);
    if (categoryFilter) filter._id = { $in: await EventCategory.distinct('eventId', categoryFilter) };
    const raceMonth = monthRange(req.query);
    if (raceMonth) (filter.$and ||= []).push({ 'dateInfo.raceDate': raceMonth });

    // Giải chưa diễn ra trước (ngày gần nhất trước), giải đã xong sau (mới xong trước): khóa raceKey đổi dấu theo nhóm.
    const isFinished = { $or: [{ $eq: ['$status', 'COMPLETED'] }, { $lte: ['$dateInfo.raceDate', now] }] };
    // $convert thay $toLong: một giải dữ liệu bẩn (ngày lưu dạng chuỗi) không được làm cả danh sách lỗi 500.
    const raceTime = { $convert: { input: '$dateInfo.raceDate', to: 'long', onError: null, onNull: null } };
    const sort = order === 'newest' ? {createdAt:-1,_id:1} : order === 'relevance' ? {searchScore:-1,finishedRank:1,raceKey:1,_id:1} : {finishedRank:1,raceKey:1,_id:1};
    const [result] = await Event.aggregate([
      {$match:filter},
      {$addFields:{finishedRank:{$cond:[isFinished,1,0]},raceKey:{$cond:[isFinished,{$subtract:[0,raceTime]},raceTime]}}},
      ...(order === 'relevance' ? [{$addFields:{searchScore:relevance(req.query.search)}}] : []),
      {$facet:{events:[{$sort:sort},{$skip:(page-1)*limit},{$limit:limit},{$project:{slug:1,name:1,status:1,dateInfo:1,location:1,createdAt:1,bannerUrl:1,logoUrl:1}}], count:[{$count:'total'}]}},
    ]);
    const events=result.events, total=result.count[0]?.total || 0;

    const categories = events.length ? await EventCategory.find({ eventId: { $in: events.map(event => event._id) } })
      .select('eventId distance price quotaSold quotaTotal').sort({ distance: 1 }).lean() : [];
    const byEvent = new Map();
    for (const category of categories) {
      const key = String(category.eventId);
      if (!byEvent.has(key)) byEvent.set(key, []);
      byEvent.get(key).push(category);
    }
    for (const event of events) {
      const items = byEvent.get(String(event._id)) || [];
      const labels = list => [...new Set(list.map(category => distanceLabel(category.distance)))];
      event.categories = labels(items);
      // Đang lọc cự ly hoặc giá: thẻ tô đậm cự ly khớp và "Giá từ" chỉ tính trên các cự ly đó (P31, L5).
      const matched = categoryFilter ? items.filter(category => categoryMatches(category, categoryFilter)) : null;
      if (matched) event.matchedCategories = labels(matched);
      const priced = matched?.length ? matched : items;
      event.price = priced.length ? Math.min(...priced.map(category => category.price)) : null;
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
      .select("_id slug name status bannerUrl logoUrl dateInfo.raceDate addons")
      .lean();

    if (!event) {
      return res.status(404).json({ message: "Event not found." });
    }

    const categories = await EventCategory.find({ eventId: event._id })
      .select("code name distance price quotaTotal quotaSold quotaHold rules")
      .sort({ distance: 1 })
      .lean();

    event.addons = require('../../lib/eventAddons.cjs').eventAddons(event);
    return res.status(200).json({ event, categories });
  } catch (error) {
    return next(error);
  }
}

async function listResults(req, res, next) {
  try {
    const event = await Event.findOne({ slug: req.params.slug, ...availableEvent, status: { $in: PUBLIC_EVENT_STATUSES } }).lean();
    assert(event, 404, 'Event not found.');
    // Người về đích có giờ chip thật hoặc giờ súng; DNF/DNS/DQ đứng cuối và không chiếm hạng.
    const filter = { eventId: event._id, status: { $in: ['CONFIRMED', 'CHECKED_IN', 'KIT_COLLECTED'] }, $or: [
      { 'finishResult.status': { $in: ['DNF', 'DNS', 'DQ'] } },
      finishedResultFilter(),
    ] };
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
    // Chuẩn hóa NFC như tên đã lưu, để chữ có dấu gõ kiểu tổ hợp vẫn tìm ra.
    const search = typeof req.query.search === 'string' ? escapeRegex(req.query.search.normalize('NFC').trim().slice(0, 120)) : '';
    // Giờ súng là giờ xếp hạng; dữ liệu cũ chưa có giờ súng dùng chip time như trước.
    const hasGunTime = { $regexMatch: { input: { $ifNull: ['$finishResult.gunTime', ''] }, regex: RESULT_TIME } };
    const part = index => ({ $toInt: { $arrayElemAt: [{ $split: ['$rankingTime', ':'] }, index] } });
    const [facet] = await Registration.aggregate([
      { $match: filter },
      // Mỗi trạng thái không hoàn thành có nhóm riêng để giữ thứ tự ổn định và không chiếm hạng.
      { $addFields: { resultOrder: { $switch: { branches: [
        { case: { $eq: ['$finishResult.status', 'DNF'] }, then: 1 }, { case: { $eq: ['$finishResult.status', 'DNS'] }, then: 2 },
        { case: { $eq: ['$finishResult.status', 'DQ'] }, then: 3 },
      ], default: 0 } } } },
      { $addFields: { rankingTime: { $cond: [hasGunTime, '$finishResult.gunTime', '$finishResult.chipTime'] } } },
      // DNF/DNS không đi qua nhánh tách giờ. Log mới dùng số giây; kết quả cũ được đổi sang giây trong cùng pipeline.
      { $addFields: { rankingSeconds: { $cond: [{ $eq: ['$resultOrder', 0] }, { $cond: [
        { $and: [hasGunTime, { $isNumber: '$finishResult.gunTimeSec' }, { $gte: ['$finishResult.gunTimeSec', 0] }] }, '$finishResult.gunTimeSec',
        { $add: [{ $multiply: [part(0), 3600] }, { $multiply: [part(1), 60] }, part(2)] },
      ] }, null] } } },
      // Hạng tính trong từng cự ly (và trong giới tính nếu đang lọc), trước khi tìm kiếm và phân trang,
      // để người về nhất 5K và người về nhất 21K đều hạng 1, và tìm tên không làm đổi hạng. Chia nhóm theo cả
      // resultOrder để DNF/DNS không chiếm chỗ trong thứ hạng; sau đó bỏ hạng của họ.
      { $setWindowFields: { partitionBy: { categoryId: '$categoryId', resultOrder: '$resultOrder' }, sortBy: { rankingSeconds: 1, _id: 1 }, output: { rank: { $sum: 1, window: { documents: ['unbounded', 'current'] } } } } },
      { $addFields: { rank: { $cond: [{ $eq: ['$resultOrder', 0] }, '$rank', null] } } },
      ...(search ? [{ $match: { $or: [
        { 'runnerProfile.fullName': { $regex: search, $options: 'i' } }, { bibNumber: { $regex: search, $options: 'i' } },
      ] } }] : []),
      // Vé thuộc cự ly không còn tồn tại xuống cuối bảng; thêm categoryId và _id để thứ tự giữa các trang ổn định.
      { $addFields: { categoryOrder: { $let: { vars: { index: { $indexOfArray: [categories.map(category => category._id), '$categoryId'] } },
        in: { $cond: [{ $lt: ['$$index', 0] }, categories.length, '$$index'] } } } } },
      { $sort: { categoryOrder: 1, categoryId: 1, resultOrder: 1, rank: 1, bibNumber: 1, _id: 1 } },
      { $facet: {
        rows: [{ $skip: (page - 1) * limit }, { $limit: limit },
          { $project: { rank: 1, bibNumber: 1, categoryId: 1, fullName: '$runnerProfile.fullName', gender: '$runnerProfile.gender', chipTime: { $cond: [{ $eq: ['$resultOrder', 0] }, '$finishResult.chipTime', null] }, gunTime: { $cond: [{ $and: [hasGunTime, { $eq: ['$resultOrder', 0] }] }, '$finishResult.gunTime', null] },
            resultStatus: { $arrayElemAt: [['FINISHED', 'DNF', 'DNS', 'DQ'], '$resultOrder'] } } }],
        total: [{ $count: 'count' }],
      } },
    ]);
    const byId = new Map(categories.map(category => [String(category._id), category]));
    const results = facet.rows.map(({ categoryId, _id, ...row }) => ({ ...row, category: byId.get(String(categoryId)) || null }));
    const total = facet.total[0]?.count || 0;
    res.json({ results, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
}
module.exports = { listEvents, listCities, getEventBySlug, listEventCategories, listResults };
