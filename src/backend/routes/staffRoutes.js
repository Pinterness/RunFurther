const express = require("express");
const {
  verifyUserToken,
  verifyStaffLoginCode,
  requireAccountType,
  requireEventRoles,
} = require("../middlewares/authMiddleware");
const {
  staffLogin,
  staffSession,
  searchRunner,
  checkinRunner,
  issueRaceKit,
  applyVolunteer,
  listVolunteerApplications,
  listMyVolunteerApplications,
  reviewVolunteerApplication,
} = require("../controllers/staffController");

const router = express.Router();
const raceOps = require('../controllers/raceOpsController');
const { reportRoles, opsRoles, timingRoles } = require('../services/raceOpsPolicy');
const rateLimit = require('../middlewares/rateLimit');
const accountKey = req => String(req.staffAccount?._id || req.ip);
const raceOpsReadLimit = rateLimit(300, 60000, accountKey);
const raceOpsWriteLimit = rateLimit(240, 60000, accountKey);
// Ghi đích dồn dập không được dùng hết lượt gửi báo khẩn của cùng người trực.
const raceOpsReportLimit = rateLimit(60, 60000, accountKey);
const broadcasts = require('../controllers/opsBroadcastController');
const timing = require('../controllers/timingController');
router.post('/events/:eventId/start', requireEventRoles(timingRoles), raceOpsWriteLimit, timing.saveStart);
router.get('/events/:eventId/start', requireEventRoles([...timingRoles, 'STAFF_MANAGER']), raceOpsReadLimit, timing.listStarts);
router.post('/events/:eventId/finish', requireEventRoles(timingRoles), raceOpsWriteLimit, timing.saveFinish);
router.get('/events/:eventId/finish', requireEventRoles(timingRoles), raceOpsReadLimit, timing.listFinishes);
router.post('/events/:eventId/finish/:finishId/assign-bib', requireEventRoles(timingRoles), raceOpsWriteLimit, timing.assignBib);
router.post('/events/:eventId/finish/:finishId/unassign-bib', requireEventRoles(timingRoles), raceOpsWriteLimit, timing.unassignBib);
router.post('/events/:eventId/finish/:finishId/undo', requireEventRoles(timingRoles), raceOpsWriteLimit, timing.undoFinish);
router.post('/events/:eventId/broadcasts', requireEventRoles(opsRoles), raceOpsWriteLimit, broadcasts.createBroadcast);
router.get('/events/:eventId/broadcasts', requireEventRoles(require('../services/staffPolicy').staffRoles), raceOpsReadLimit, broadcasts.listBroadcasts);
router.post('/events/:eventId/broadcasts/:broadcastId/read', requireEventRoles(require('../services/staffPolicy').staffRoles), raceOpsWriteLimit, broadcasts.readBroadcast);
router.post('/events/:eventId/reports', requireEventRoles(reportRoles), raceOpsReportLimit, raceOps.createReport);
router.get('/events/:eventId/reports', requireEventRoles(opsRoles), raceOpsReadLimit, raceOps.listReports);
router.post('/events/:eventId/reports/:reportId/ack', requireEventRoles(opsRoles), raceOpsWriteLimit, raceOps.acknowledgeReport);
router.post('/events/:eventId/reports/:reportId/close', requireEventRoles(opsRoles), raceOpsWriteLimit, raceOps.closeReport);
router.get('/events/:eventId/race-ops/stats', requireEventRoles([...timingRoles, 'STAFF_MANAGER']), raceOpsReadLimit, raceOps.getStats);
router.post('/events/:eventId/reports/:reportId/confirm-dnf', requireEventRoles(['EVENT_ADMIN']), raceOpsWriteLimit, raceOps.confirmReportDnf);
const stations = require('../controllers/stationController');
router.get('/events/:eventId/stations', requireEventRoles(['EVENT_ADMIN', 'STAFF_MANAGER']), stations.listStations);
router.post('/events/:eventId/stations', requireEventRoles(['EVENT_ADMIN', 'STAFF_MANAGER']), stations.createStation);
router.get('/volunteers/me', verifyUserToken, listMyVolunteerApplications);

// Staff Login with PIN
router.post("/events/:eventId/login", require('../middlewares/rateLimit')(15), staffLogin);
router.get('/events/:eventId/session', requireEventRoles(require('../services/staffPolicy').staffRoles), staffSession);

// Volunteer Application (Public)
router.post("/events/:eventId/volunteers/apply", require('../middlewares/rateLimit')(30), (req, res, next) => req.headers.authorization ? verifyUserToken(req, res, next) : next(), applyVolunteer);

// Volunteer Management for Staff Manager / Event Admin
router.get(
  "/events/:eventId/volunteers",
  requireEventRoles(['EVENT_ADMIN', 'STAFF_MANAGER']),
  listVolunteerApplications,
);
router.post(
  "/events/:eventId/volunteers/:applicationId/review",
  requireEventRoles(['EVENT_ADMIN', 'STAFF_MANAGER']),
  reviewVolunteerApplication,
);

// Search runners (Accessible by staff login code or logged-in user token)
router.get("/events/:eventId/search", requireEventRoles(['EVENT_ADMIN', 'STAFF_MANAGER', 'CHECKIN', 'RACE_KIT']), searchRunner);

// Check-in (Accessible with staff PIN or event token)
router.post("/events/:eventId/checkin", requireEventRoles(['EVENT_ADMIN', 'STAFF_MANAGER', 'CHECKIN']), checkinRunner);

// Race-kit issuance (1-Click)
router.post("/events/:eventId/race-kit", requireEventRoles(['EVENT_ADMIN', 'STAFF_MANAGER', 'RACE_KIT']), issueRaceKit);

module.exports = router;
