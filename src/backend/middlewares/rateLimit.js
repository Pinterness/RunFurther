// Per-process protection. Use a shared store for multiple API instances.
// keyOf: đếm theo gì, mặc định theo IP; ví dụ đổi mật khẩu đếm theo từng tài khoản (req.userId).
function rateLimit(max = 30, windowMs = 60000, keyOf = req => req.ip) {
  const buckets = new Map();
  const timer = setInterval(() => {
    for (const [key, value] of buckets) if (value.until <= Date.now()) buckets.delete(key);
  }, windowMs);
  timer.unref();
  return (req, res, next) => {
    const key = keyOf(req);
    let item = buckets.get(key);
    if (!item || item.until <= Date.now()) { item = { count: 0, until: Date.now() + windowMs }; buckets.set(key, item); }
    if (++item.count > max) {
      res.set('Retry-After', String(Math.ceil((item.until - Date.now()) / 1000)));
      return res.status(429).json({ message: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.' });
    }
    next();
  };
}
module.exports = rateLimit;
