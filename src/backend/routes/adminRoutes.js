const express = require('express');
const { verifyUserToken, requireSuperAdmin, requireEventAdmin } = require('../middlewares/authMiddleware');
const { getPlatformOverview, listManagedEvents } = require('../controllers/adminController');

const router = express.Router();
const management = require('../controllers/managementController');
const organizer = require('../controllers/organizerController');
const volunteers = require('../controllers/staffController');
const stations = require('../controllers/stationController');
const platform = require('../controllers/platformController');
const images = require('../controllers/imageController');
const imageLimit = require('../middlewares/rateLimit')(20);
const imageBody = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' });
router.post('/images', verifyUserToken, platform.requireOrganizerApproval, imageLimit, imageBody, images.upload);
router.post('/events/:eventId/images', verifyUserToken, requireEventAdmin, imageLimit, imageBody, images.upload);
router.get('/organizer-access', verifyUserToken, platform.getApplication);
router.post('/organizer-access', verifyUserToken, platform.apply);
router.get('/platform/applications', verifyUserToken, requireSuperAdmin, platform.listApplications);
router.post('/platform/applications/:applicationId/review', verifyUserToken, requireSuperAdmin, platform.reviewApplication);
router.get('/platform/events', verifyUserToken, requireSuperAdmin, platform.listEvents);
router.post('/platform/events/:eventId/moderation', verifyUserToken, requireSuperAdmin, platform.moderateEvent);
router.get('/platform/events/:eventId/history', verifyUserToken, requireSuperAdmin, platform.history);
const topupAccount = require('../controllers/topupAccountController');
router.get('/platform/topup-account', verifyUserToken, requireSuperAdmin, topupAccount.getTopupAccountSetting);
router.put('/platform/topup-account', verifyUserToken, requireSuperAdmin, topupAccount.saveTopupAccountSetting);
const userAdmin = require('../controllers/userAdminController');
router.get('/platform/users', verifyUserToken, requireSuperAdmin, userAdmin.listUsers);
router.patch('/platform/users/:id/status', verifyUserToken, requireSuperAdmin, userAdmin.setUserStatus);
router.post('/platform/users/:id/reset-password', verifyUserToken, requireSuperAdmin, userAdmin.resetUserPassword);
router.delete('/platform/users/:id/avatar', verifyUserToken, requireSuperAdmin, userAdmin.removeUserAvatar);
router.get('/platform/password-requests', verifyUserToken, requireSuperAdmin, userAdmin.listPasswordRequests);
router.post('/platform/password-requests/:id/dismiss', verifyUserToken, requireSuperAdmin, userAdmin.dismissPasswordRequest);
router.get('/events/:eventId', verifyUserToken, requireEventAdmin, organizer.getEvent);
router.get('/events/:eventId/staff', verifyUserToken, requireEventAdmin, organizer.listStaff);
router.get('/events/:eventId/stations', verifyUserToken, requireEventAdmin, stations.listStations);
router.post('/events/:eventId/stations', verifyUserToken, requireEventAdmin, stations.createStation);
router.get('/events/:eventId/volunteers', verifyUserToken, requireEventAdmin, volunteers.listVolunteerApplications);
router.post('/events/:eventId/volunteers/:applicationId/review', verifyUserToken, requireEventAdmin, volunteers.reviewVolunteerApplication);
router.post('/events/:eventId/staff', verifyUserToken, requireEventAdmin, organizer.createStaff);
router.patch('/events/:eventId/staff/:accountId', verifyUserToken, requireEventAdmin, organizer.updateStaff);
router.post('/events', verifyUserToken, platform.requireOrganizerApproval, management.createEvent);
router.patch('/events/:eventId', verifyUserToken, requireEventAdmin, management.updateEvent);
router.post('/events/:eventId/categories', verifyUserToken, requireEventAdmin, management.saveCategory);
router.patch('/events/:eventId/categories/:categoryId', verifyUserToken, requireEventAdmin, management.saveCategory);
router.get('/events/:eventId/registrations', verifyUserToken, requireEventAdmin, management.listRunners);
router.get('/events/:eventId/runners/export', verifyUserToken, requireEventAdmin, management.exportRunners);
router.get('/events/:eventId/revenue', verifyUserToken, requireEventAdmin, management.revenueReport);
router.put('/events/:eventId/registrations/:registrationId/result', verifyUserToken, requireEventAdmin, management.saveResult);
router.post('/events/:eventId/results/bulk', verifyUserToken, requireEventAdmin, management.bulkSaveResults);
router.get('/events/:eventId/refunds/summary', verifyUserToken, requireEventAdmin, management.refundSummary);
router.post('/events/:eventId/refund-all', verifyUserToken, requireEventAdmin, management.refundAll);
router.get('/platform/events/:eventId/refunds/summary', verifyUserToken, requireSuperAdmin, management.refundSummary);
router.post('/platform/events/:eventId/refund-all', verifyUserToken, requireSuperAdmin, management.refundAll);
const { listPayments, reviewPayment } = require('../controllers/paymentController');
router.get('/events/:eventId/payments', verifyUserToken, requireEventAdmin, listPayments);
router.post('/events/:eventId/payments/:paymentId/review', verifyUserToken, requireEventAdmin, reviewPayment);
router.get('/payments', verifyUserToken, requireSuperAdmin, listPayments);
router.post('/payments/:paymentId/review', verifyUserToken, requireSuperAdmin, reviewPayment);
const sepay = require('../controllers/sepayController');
router.get('/platform/sepay/receipts', verifyUserToken, requireSuperAdmin, sepay.listReceipts);
router.post('/platform/sepay/receipts/:receiptId/retry', verifyUserToken, requireSuperAdmin, sepay.retryReceipt);
router.get('/events/:eventId/payments/sepay/receipts', verifyUserToken, requireEventAdmin, sepay.listReceipts);
router.post('/events/:eventId/payments/sepay/receipts/:receiptId/retry', verifyUserToken, requireEventAdmin, sepay.retryReceipt);
router.post('/events/:eventId/payments/sepay/receipts/:receiptId/credit-wallet', verifyUserToken, requireEventAdmin, sepay.creditReceiptToWallet);

// Global-only operations.
router.get('/platform/overview', verifyUserToken, requireSuperAdmin, getPlatformOverview);

// Event ownership is required; platform moderators cannot operate events.
router.get('/events/:eventId/access', verifyUserToken, requireEventAdmin, (req, res) => {
  res.status(200).json({
    eventId: req.eventId,
    role: 'EVENT_ADMIN',
  });
});

// Only events owned by the current organizer are returned.
router.get('/events', verifyUserToken, async (req, res, next) => {
  try {
    const User = require('../models/User');
    const user = await User.findOne({ _id: req.userId, status: 'ACTIVE' }).select('systemRole');
    if (!user) {
      return res.status(403).json({ message: 'Administrator access is required.' });
    }

    req.currentUser = user;
    return listManagedEvents(req, res, next);
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
