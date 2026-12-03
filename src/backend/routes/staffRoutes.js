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
const raceOpsLimit = require('../middlewares/rateLimit')(30, 60000, req => String(req.staffAccount?._id || req.ip));
const broadcasts = require('../controllers/opsBroadcastController');
const timing = require('../controllers/timingController');
router.post('/events/:eventId/start', requireEventRoles(timingRoles), raceOpsLimit, timing.saveStart);
router.get('/events/:eventId/start', requireEventRoles([...timingRoles, 'STAFF_MANAGER']), raceOpsLimit, timing.listStarts);
router.post('/events/:eventId/finish', requireEventRoles(timingRoles), raceOpsLimit, timing.saveFinish);
router.get('/events/:eventId/finish', requireEventRoles(timingRoles), raceOpsLimit, timing.listFinishes);
router.post('/events/:eventId/finish/:finishId/assign-bib', requireEventRoles(timingRoles), raceOpsLimit, timing.assignBib);
router.post('/events/:eventId/finish/:finishId/undo', requireEventRoles(timingRoles), raceOpsLimit, timing.undoFinish);
router.post('/events/:eventId/broadcasts', requireEventRoles(opsRoles), raceOpsLimit, broadcasts.createBroadcast);
router.get('/events/:eventId/broadcasts', requireEventRoles(require('../services/staffPolicy').staffRoles), raceOpsLimit, broadcasts.listBroadcasts);
router.post('/events/:eventId/broadcasts/:broadcastId/read', requireEventRoles(require('../services/staffPolicy').staffRoles), raceOpsLimit, broadcasts.readBroadcast);
router.post('/events/:eventId/reports', requireEventRoles(reportRoles), raceOpsLimit, raceOps.createReport);
router.get('/events/:eventId/reports', requireEventRoles(opsRoles), raceOpsLimit, raceOps.listReports);
router.post('/events/:eventId/reports/:reportId/ack', requireEventRoles(opsRoles), raceOpsLimit, raceOps.acknowledgeReport);
router.post('/events/:eventId/reports/:reportId/close', requireEventRoles(opsRoles), raceOpsLimit, raceOps.closeReport);
router.get('/events/:eventId/race-ops/stats', requireEventRoles([...timingRoles, 'STAFF_MANAGER']), raceOpsLimit, raceOps.getStats);
router.post('/events/:eventId/reports/:reportId/confirm-dnf', requireEventRoles(['EVENT_ADMIN']), raceOpsLimit, raceOps.confirmReportDnf);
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
