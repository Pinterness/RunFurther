const { escapeRegex, httpError } = require('../lib/errors');
const errorCodes = require('../lib/errorCodes');
const { DISTANCE_GROUPS, PRICE_BUCKETS, distanceGroupOf } = require('../../lib/eventFilterOptions.cjs');
const vowels = { a:'aàáạảãâầấậẩẫăằắặẳẵ', e:'eèéẹẻẽêềếệểễ', i:'iìíịỉĩ', o:'oòóọỏõôồốộổỗơờớợởỡ', u:'uùúụủũưừứựửữ', y:'yỳýỵỷỹ', d:'dđ' };
function words(value) {
  return String(value || '').slice(0,120).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0,8);
}
function pattern(value) {
  return [...value].map(c => (vowels[c] ? '['+vowels[c]+']' : escapeRegex(c))+'[\u0300-\u036f]*').join('');
}
const fields = ['name','location.city','location.venue'];
function searchConditions(value, paths = fields) {
  return words(value).map(word => ({ $or: paths.map(path => ({ [path]: { $regex:pattern(word), $options:'i' } })) }));
}
function relevance(value) {
  const phrase=words(value).map(pattern).join('\\s+');
  const match=(field, regex, weight)=>({ $cond:[{$regexMatch:{input:{$ifNull:['$'+field,'']},regex,options:'i'}},weight,0] });
  return { $add:[match('name','^'+phrase+'$',80),match('name',phrase,40),match('location.city',phrase,30),match('location.venue',phrase,10),...words(value).flatMap(word=>fields.map((field,i)=>match(field,pattern(word),[8,5,2][i])))] };
}
// ---- Tham số lọc của GET /api/events (P31) ----
// Express 4 đọc ?distance[$gt]=0 thành object và ?city=a&city=b thành mảng. Tham số lặp thì lấy giá trị đầu; không phải
// chuỗi hoặc ngoài danh sách thì trả 400, để không có toán tử Mongo nào lọt vào câu truy vấn.
const invalid = message => httpError(400, message, errorCodes.INVALID_QUERY);
function singleParam(query, key) {
  let value = query[key];
  if (Array.isArray(value)) value = value[0];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalid(`Tham số ${key} không hợp lệ.`);
  return value.trim() || undefined;
}

/**
 * Điều kiện trên một cự ly: nhóm cự ly (hoặc khoảng số của link cũ) và mức giá. Gộp vào một điều kiện để "Half +
 * Miễn phí" chỉ khớp giải có chính cự ly Half miễn phí, không khớp giải có 21K tính phí cạnh 3K miễn phí.
 * @param {object} query req.query
 * @returns {object|null} Bộ lọc cho EventCategory, hoặc null khi không lọc theo cự ly hay giá.
 */
function categoryConditions(query) {
  const distance = singleParam(query, 'distance');
  const min = singleParam(query, 'distanceMin'), max = singleParam(query, 'distanceMax');
  const price = singleParam(query, 'price');
  if (distance !== undefined && (min !== undefined || max !== undefined)) {
    throw invalid('Chỉ chọn một cách lọc cự ly: nhóm cự ly hoặc khoảng km.');
  }
  const condition = {};
  if (distance !== undefined) {
    // Link cũ dạng số (?distance=21 từ trang chủ) được đổi sang nhóm chứa quãng đường đó.
    const group = Object.hasOwn(DISTANCE_GROUPS, distance) ? distance
      : /^\d+(\.\d+)?$/.test(distance) ? distanceGroupOf(Number(distance)) : null;
    if (!group) throw invalid('Nhóm cự ly không hợp lệ.');
    const range = DISTANCE_GROUPS[group];
    condition.distance = { $gte: range.min, ...(range.max === undefined ? {} : { $lt: range.max }) };
  } else if (min !== undefined || max !== undefined) {
    const range = {};
    for (const [value, operator] of [[min, '$gte'], [max, '$lt']]) {
      if (value === undefined) continue;
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) throw invalid('Khoảng cự ly không hợp lệ.');
      range[operator] = number;
    }
    if (range.$gte !== undefined && range.$lt !== undefined && range.$lt <= range.$gte) throw invalid('Khoảng cự ly không hợp lệ.');
    condition.distance = range;
  }
  if (price !== undefined) {
    if (!Object.hasOwn(PRICE_BUCKETS, price)) throw invalid('Mức giá không hợp lệ.');
    condition.price = { ...PRICE_BUCKETS[price].range };
  }
  return Object.keys(condition).length ? condition : null;
}

// ---- Thành phố (P31, L4) ----
// Tên thành phố do ban tổ chức gõ tự do ("TP. Hồ Chí Minh", "Hồ Chí Minh"), người dùng lại gõ "HCM", "Sài Gòn".
// So bằng khóa chuẩn hóa: bỏ dấu, bỏ tiền tố "TP."/"Thành phố", đổi tên gọi khác về một tên.
const CITY_ALIASES = Object.freeze({ hcm: 'ho chi minh', tphcm: 'ho chi minh', 'sai gon': 'ho chi minh', saigon: 'ho chi minh', hn: 'ha noi' });
function cityKey(value) {
  // Mọi dấu câu (chấm, phẩy, gạch nối) thành khoảng trắng: "Bà Rịa-Vũng Tàu" và "Bà Rịa - Vũng Tàu" là một.
  const plain = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
  // Chỉ bỏ "TP"/"Thành phố" khi đứng thành một từ riêng, để "Thạnh Phong" không bị cắt thành "ng".
  const key = plain.replace(/^(thanh pho|tp)(\s+|$)/, '');
  return CITY_ALIASES[key] || key;
}
/**
 * Tên gốc trong DB khớp với thành phố người dùng chọn hoặc gõ. Có tên trùng hẳn khóa (chọn từ danh sách) thì chỉ lấy
 * những tên đó, để "Vinh" không kéo theo "Vĩnh Long", "Quận 1" không kéo theo "Quận 10". Không trùng hẳn (gõ dở "can")
 * thì khớp ở đầu một từ.
 * @param {string} city Thành phố từ query.
 * @param {string[]} names Các tên đang có trong giải công khai.
 * @returns {string[]|null} null khi không còn gì để lọc (ví dụ chỉ gõ "TP").
 */
function matchingCityNames(city, names) {
  const wanted = cityKey(city);
  if (!wanted) return null;
  const keyed = names.map(name => [name, cityKey(name)]);
  const exact = keyed.filter(([, key]) => key === wanted).map(([name]) => name);
  if (exact.length) return exact;
  return keyed.filter(([, key]) => (' ' + key).includes(' ' + wanted)).map(([name]) => name);
}

// ---- Giai đoạn đăng ký (P31, L6) ----
// Dịch đúng luật của registrationPhase (src/lib/eventPhase.js), hàm quyết định nhãn trên thẻ giải, thành điều kiện Mongo
// đặt trước $facet: lọc sau khi phân trang sẽ ra trang thiếu thẻ và tổng sai. Trạng thái trong DB không tự đổi theo ngày
// (giải Cần Thơ vẫn REGISTRATION_OPEN dù đã quá hạn), nên mọi giai đoạn đều xét cả mốc ngày.
const PHASES = Object.freeze(['open', 'upcoming', 'closed', 'finished']);
function phaseCondition(phase, now) {
  const finished = { $or: [{ status: 'COMPLETED' }, { 'dateInfo.raceDate': { $lte: now } }] };
  if (phase === 'finished') return finished;
  const notFinished = { status: { $ne: 'COMPLETED' }, 'dateInfo.raceDate': { $gt: now } };
  const conditions = {
    open: { status: 'REGISTRATION_OPEN', 'dateInfo.registrationStart': { $lte: now }, 'dateInfo.registrationEnd': { $gt: now } },
    upcoming: { status: { $in: ['REGISTRATION_OPEN', 'PUBLISHED'] }, 'dateInfo.registrationStart': { $gt: now } },
    // Như registrationPhase: đang mở mà chưa tới giờ mở thì là "sắp mở"; còn lại thiếu một mốc hoặc đã quá hạn là "đã đóng".
    closed: { $or: [
      { status: 'REGISTRATION_CLOSED' },
      { status: 'REGISTRATION_OPEN', 'dateInfo.registrationStart': { $not: { $gt: now } }, $or: [
        { 'dateInfo.registrationStart': null }, { 'dateInfo.registrationEnd': null }, { 'dateInfo.registrationEnd': { $lte: now } },
      ] },
    ] },
  };
  return { $and: [notFinished, conditions[phase]] };
}
/**
 * @param {object} query req.query, tham số phase.
 * @param {Date} now
 * @returns {object|null} Điều kiện Mongo của giai đoạn, hoặc null khi không lọc.
 */
function phaseFilter(query, now) {
  const phase = singleParam(query, 'phase');
  if (phase === undefined) return null;
  if (!PHASES.includes(phase)) throw invalid('Trạng thái đăng ký không hợp lệ.');
  return phaseCondition(phase, now);
}

// Kiểm một cự ly (đã đọc ra) có khớp điều kiện của categoryConditions không, để thẻ giải biết cự ly nào khớp bộ lọc.
const COMPARE = { $eq: (a, b) => a === b, $gt: (a, b) => a > b, $gte: (a, b) => a >= b, $lt: (a, b) => a < b, $lte: (a, b) => a <= b };
function categoryMatches(category, condition) {
  return Object.entries(condition).every(([field, range]) =>
    Object.entries(range).every(([operator, bound]) => COMPARE[operator](category[field], bound)));
}

const VIETNAM_OFFSET_MS = 7 * 3600000;
/**
 * Khoảng thời gian của một tháng theo giờ Việt Nam (+07:00). CI và server chạy UTC, nên 05:00 sáng 01-03 giờ Việt Nam
 * (22:00 ngày 28-02 UTC) vẫn phải thuộc tháng 3.
 * @param {object} query req.query, tham số month dạng YYYY-MM.
 * @returns {{ $gte: Date, $lt: Date }|null}
 */
function monthRange(query) {
  const month = singleParam(query, 'month');
  if (month === undefined) return null;
  // Năm từ 1900: Date.UTC hiểu năm 0–99 là 1900+, nên "0099-05" sẽ thành tháng 5/1999.
  const match = /^(19\d{2}|[2-9]\d{3})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) throw invalid('Tháng không hợp lệ (dạng YYYY-MM).');
  const year = Number(match[1]), index = Number(match[2]) - 1;
  return { $gte: new Date(Date.UTC(year, index, 1) - VIETNAM_OFFSET_MS), $lt: new Date(Date.UTC(year, index + 1, 1) - VIETNAM_OFFSET_MS) };
}

module.exports = { words, pattern, searchConditions, relevance, singleParam, categoryConditions, monthRange, cityKey, matchingCityNames, phaseFilter, PHASES, categoryMatches };
