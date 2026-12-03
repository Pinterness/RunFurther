const mongoose = require('mongoose');
const { assert } = require('../lib/errors');
async function raceOpsFeed(Model, filter, query) {
  const since = query.since === undefined ? new Date(0) : typeof query.since === 'string' && query.since.trim() ? new Date(query.since) : new Date(NaN);
  assert(Number.isFinite(+since), 400, 'Mốc since không hợp lệ.', 'INVALID_QUERY');
  const asOf = new Date(), conditions = [{ ...filter, updatedAt: { $gte: since, $lte: asOf } }];
  if (query.afterId !== undefined) {
    assert(typeof query.afterId === 'string' && /^[a-f\d]{24}$/i.test(query.afterId) && query.since !== undefined, 400, 'Mốc afterId không hợp lệ.', 'INVALID_QUERY');
    conditions.push({ $or: [{ updatedAt: { $gt: since } }, { updatedAt: since, _id: { $gt: new mongoose.Types.ObjectId(query.afterId) } }] });
  }
  const found = await Model.find({ $and: conditions }).sort({ updatedAt: 1, _id: 1 }).limit(201).lean();
  const rows = found.slice(0, 200), hasMore = found.length > 200, last = rows.at(-1);
  // Cặp giờ/id không bỏ sót khi nhiều bản ghi cùng mili giây; client ghép các trang theo id.
  return { rows, hasMore, nextSince: (hasMore ? last.updatedAt : asOf).toISOString(), nextId: hasMore ? String(last._id) : null };
}
module.exports = { raceOpsFeed };
