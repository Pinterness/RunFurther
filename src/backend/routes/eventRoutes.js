const express = require('express');
const {
  listEvents,
  listCities,
  getEventBySlug,
  listEventCategories,
  listResults,
} = require('../controllers/eventController');

const router = express.Router();

router.get('/', listEvents);
// Đặt trước /:slug để "cities" không bị hiểu là slug của một giải.
router.get('/cities', listCities);
router.get('/:slug', getEventBySlug);
router.get('/:slug/categories', listEventCategories);
router.get('/:slug/results', listResults);

module.exports = router;
