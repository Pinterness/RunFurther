const { httpError } = require('../lib/errors');
const { contentValidators, firstContentError } = require('../lib/eventContent');

function eventContentPatch(body) {
  const patch = {};
  const failure = firstContentError(body);
  if (failure) throw Object.assign(httpError(400, failure.message), { field: failure.field });
  for (const field of Object.keys(contentValidators)) {
    if (body[field] === undefined) continue;
    // Kiểm trước khi gán vào model: chuỗi giá hoặc chuỗi "false" không được Mongoose tự ép kiểu.
    patch[field] = body[field];
  }
  return patch;
}

module.exports = { eventContentPatch };
