const express = require('express');

// Image payloads are accepted only on the two authenticated create routes.
const contentImageBody = express.json({ limit: '3mb' });
const json = express.json();
function usualJson(req, res, next) {
  if (req.method === 'POST' && /^\/api\/(posts|marketplace)\/?$/i.test(req.path)) return next();
  return json(req, res, next);
}

module.exports = { contentImageBody, usualJson };
