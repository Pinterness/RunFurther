const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPlainText = value => typeof value === 'string' && !/(?:<[!/]?[a-z][^>]*>|<!--[\s\S]*?-->)/i.test(value);
const hasText = value => isPlainText(value) && value.trim().length > 0;
const isTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const isDate = value => (value instanceof Date || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(new Date(value).getTime());
const fieldValidators = {
  label: value => hasText(value) && value.length <= 120,
  place: value => isPlainText(value) && value.length <= 200,
  note: value => isPlainText(value) && value.length <= 1000,
  code: value => typeof value === 'string' && value.length <= 40 && /^[a-zA-Z0-9_.-]+$/.test(value),
  name: value => hasText(value) && value.length <= 80,
  price: value => Number.isSafeInteger(value) && value >= 0 && value <= 50000000,
  enabled: value => typeof value === 'boolean',
};

// Dùng cùng luật cho schema và payload API để Mongoose không ép dữ liệu sai thành dữ liệu hợp lệ.
const contentValidators = {
  description: value => isPlainText(value) && value.length <= 5000,
  schedule: value => Array.isArray(value) && value.length <= 20 && value.every(item => isRecord(item) && isTime(item.time) && fieldValidators.label(item.label)),
  kitPickup: value => isRecord(value)
    && ['place', 'note'].every(key => value[key] === undefined || fieldValidators[key](value[key]))
    && ['from', 'to'].every(key => value[key] == null || isDate(value[key]))
    && (value.from == null || value.to == null || new Date(value.from) <= new Date(value.to)),
  benefits: value => Array.isArray(value) && value.length <= 15 && value.every(item => hasText(item) && item.length <= 120),
  addons: value => Array.isArray(value) && value.length <= 6 && value.every(item => isRecord(item)
    && ['code', 'name', 'price', 'enabled'].every(key => fieldValidators[key](item[key])))
    && new Set(value.map(item => item.code.trim())).size === value.length,
};

const contentMessages = {
  description: 'Mô tả phải là chữ thuần, tối đa 5.000 ký tự, không chứa HTML.',
  schedule: 'Lịch trình tối đa 20 mục, mỗi mục cần giờ HH:mm hợp lệ và nhãn chữ thuần từ 1 đến 120 ký tự.',
  kitPickup: 'Nơi nhận kit tối đa 200 ký tự, ghi chú tối đa 1.000 ký tự bằng chữ thuần; thời gian phải hợp lệ, bắt đầu không sau kết thúc.',
  benefits: 'Quyền lợi tối đa 15 mục bằng chữ thuần, mỗi mục từ 1 đến 120 ký tự.',
  addons: 'Dịch vụ thêm tối đa 6 gói, mã không trùng tối đa 40 ký tự a-z A-Z 0-9 _ - ., tên chữ thuần từ 1 đến 80 ký tự, giá nguyên đồng từ 0 đến 50.000.000 và trạng thái bật/tắt.',
};

function firstContentError(body) {
  for (const [key, validate] of Object.entries(contentValidators)) {
    const value = body[key];
    if (value === undefined || validate(value)) continue;
    let field = key;
    if (key === 'schedule' && Array.isArray(value) && value.length <= 20) {
      const index = value.findIndex(item => !isRecord(item) || !isTime(item.time) || !fieldValidators.label(item.label));
      if (index >= 0) field = `schedule.${index}.${!isRecord(value[index]) || !isTime(value[index].time) ? 'time' : 'label'}`;
    }
    if (key === 'benefits' && Array.isArray(value) && value.length <= 15) field = `benefits.${value.findIndex(item => !hasText(item) || item.length > 120)}`;
    if (key === 'kitPickup' && isRecord(value)) {
      const invalid = ['place', 'note'].find(name => value[name] !== undefined && !fieldValidators[name](value[name]))
        || ['from', 'to'].find(name => value[name] != null && !isDate(value[name])) || 'to';
      field = `kitPickup.${invalid}`;
    }
    if (key === 'addons' && Array.isArray(value) && value.length <= 6) {
      const seen = new Set();
      for (const [index, item] of value.entries()) {
        const invalid = ['code', 'name', 'price', 'enabled'].find(name => !isRecord(item) || !fieldValidators[name](item[name]))
          || (seen.has(item.code.trim()) ? 'code' : null);
        if (invalid) { field = `addons.${index}.${invalid}`; break; }
        seen.add(item.code.trim());
      }
    }
    return { field, message: contentMessages[key] };
  }
  return null;
}

module.exports = { contentValidators, contentMessages, fieldValidators, firstContentError };
