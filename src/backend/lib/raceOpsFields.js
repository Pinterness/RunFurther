const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validReportPayload(value) {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false;
  try {
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > 4096) return false;
  } catch { return false; }
  const pending = [{ value, depth: 1 }];
  while (pending.length) {
    const current = pending.pop();
    if (current.depth > 3) return false;
    for (const [key, item] of Object.entries(current.value)) {
      if ((key === 'reason' || key === 'message') && typeof item !== 'string') return false;
      if (key.length > 2000 || (typeof item === 'string' && item.length > 2000)) return false;
      if (item && typeof item === 'object') pending.push({ value: item, depth: current.depth + 1 });
    }
  }
  return true;
}
function validReportOccurredAt(value, now = Date.now()) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.exec(value);
  const at = Date.parse(value);
  return Boolean(match && Number.isFinite(at) && new Date(match[1] + 'Z').toISOString().slice(0, 19) === match[1]
    && at >= +now - 72 * 3600000 && at <= +now + 120000);
}
module.exports = { UUID, validReportPayload, validReportOccurredAt };
