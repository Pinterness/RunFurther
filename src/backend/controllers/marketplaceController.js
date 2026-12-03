const { availableEvent, lockOperationalEvent } = require('../services/eventPolicy');
const { optionalObjectId, optionalEnum } = require('../lib/queryParams');
const crypto = require('crypto');
const MarketplaceListing = require('../models/MarketplaceListing');
const Registration = require('../models/Registration');
const Booking = require('../models/Booking');
const { ACTIVE_TICKET_STATUSES } = require('../services/bookingService');
const Event = require('../models/Event');
const User = require('../models/User');
const { changeBalance } = require('../services/walletService');
const transaction = require('../services/transaction');
const { assert, escapeRegex } = require('../lib/errors');
const { runnerDetails } = require('../services/runnerProfileService');
const { attachImage, marketplaceImageUrl, queueImageRemoval, uploadContentImage } = require('../services/contentImages');

function presentListing(listing) {
  const { image, ...publicListing } = listing.toObject ? listing.toObject() : listing;
  const imageUrl = marketplaceImageUrl(image);
  return { ...publicListing, ...(imageUrl ? { imageUrl } : {}) };
}

async function listListings(req, res, next) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = { status: 'ACTIVE', $or: [{ listingType: 'GEAR' }, { eventId: { $in: await Event.distinct('_id', availableEvent) } }] };
    const listingType = optionalEnum(req.query.listingType, ['BIB_TRANSFER', 'GEAR'], 'Loại tin');
    const eventId = optionalObjectId(req.query.eventId, 'Mã giải');
    if (listingType) filter.listingType = listingType;
    if (eventId) filter.eventId = eventId;
    if (req.query.search) filter.title = { $regex: escapeRegex(String(req.query.search).slice(0, 120)), $options: 'i' };
    const [listings, total] = await Promise.all([
      MarketplaceListing.find(filter).populate('sellerId', 'fullName').populate('eventId', 'name slug dateInfo location').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      MarketplaceListing.countDocuments(filter),
    ]);
    res.json({ listings: listings.map(presentListing), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) { next(error); }
}
async function transferableEvent(eventId, session) {
  const event = await lockOperationalEvent(eventId, session);
  assert(['PUBLISHED', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED'].includes(event.status) &&
    event.dateInfo.raceDate > new Date(), 409, 'Transfers are closed for this event.');
}
async function createListing(req, res, next) {
  try {
    const { listingType, registrationId, title, description = '', price, imageData } = req.body;
    assert(['BIB_TRANSFER', 'GEAR'].includes(listingType), 400, 'Invalid listing type.');
    assert(typeof title === 'string' && title.trim(), 400, 'Title is required.');
    assert(Number.isSafeInteger(price) && price > 0, 400, 'Price must be a positive integer in VND.');
    assert(title.trim().length <= 200 && typeof description === 'string' && description.length <= 2000, 400, 'Tiêu đề hoặc mô tả quá dài.');
    assert(imageData == null || listingType === 'GEAR', 400, 'Chỉ tin đồ chạy bộ mới được kèm ảnh.');
    const image = await uploadContentImage(imageData, 'marketplace');
    const listing = await transaction(async session => {
      const data = { listingType, sellerId: req.userId, title, description, price, originalPrice: price, ...(image ? { image } : {}) };
      if (listingType === 'BIB_TRANSFER') {
        const registration = await Registration.findOne({ _id: registrationId, userId: req.userId, status: 'CONFIRMED', 'logistics.hasCheckedIn': false, 'logistics.raceKitIssued': false }).populate('categoryId').session(session);
        assert(registration, 409, 'Ticket is not available for transfer.');
        await transferableEvent(registration.eventId, session);
        const originalPrice = registration.payment.paidAmount;
        assert(price <= Math.floor(originalPrice * 1.1), 400, 'Price exceeds 110% of original ticket price.');
        Object.assign(data, { registrationId: registration._id, eventId: registration.eventId, originalPrice, bibNumber: registration.bibNumber, categoryInfo: registration.categoryId.name });
        registration.status = 'PENDING_TRANSFER';
        await registration.save({ session });
      }
      await attachImage(image, session);
      return (await MarketplaceListing.create([data], { session }))[0];
    });
    res.status(201).json({ listing: presentListing(listing), message: 'Đã đăng tin.' });
  } catch (error) { next(error); }
}
async function buyListing(req, res, next) {
  try {
    const listing = await transaction(async session => {
      let sellerLocked = 0;
      const listing = await MarketplaceListing.findById(req.params.listingId).session(session);
      assert(listing, 404, 'Listing not found.');
      if (listing.status === 'SOLD' && String(listing.buyerId) === String(req.userId)) return listing;
      assert(listing.status === 'ACTIVE', 409, 'Listing is no longer available.');
      assert(String(listing.sellerId) !== String(req.userId), 400, 'Cannot buy your own listing.');
      const seller = await User.findOne({ _id: listing.sellerId, status: 'ACTIVE' }).session(session);
      assert(seller, 409, 'Seller account is unavailable.');
      if (listing.listingType === 'BIB_TRANSFER') {
        const profile = req.body.newRunnerProfile;
        assert(profile && ['fullName', 'email', 'phone'].every(k => typeof profile[k] === 'string' && profile[k].trim()), 400, 'New runner name, email and phone are required.');
        await transferableEvent(listing.eventId, session);
        // Một tài khoản một vé mỗi giải (P23), giống bước giữ chỗ: người mua đã có vé hoặc đang giữ chỗ giải này thì
        // không mua thêm vé chuyển nhượng. Giải đã bị khóa ở transferableEvent nên kiểm này không bị chạy chen.
        const owned = await Registration.exists({ userId: req.userId, eventId: listing.eventId, status: { $in: ACTIVE_TICKET_STATUSES } }).session(session);
        assert(!owned, 409, 'Bạn đã có vé giải này. Xem vé trong mục Vé của tôi.', 'ALREADY_REGISTERED');
        const holding = await Booking.exists({ userId: req.userId, eventId: listing.eventId, status: 'HOLD', expiresAt: { $gt: new Date() } }).session(session);
        assert(!holding, 409, 'Bạn đang giữ chỗ ở giải này. Hãy thanh toán hoặc chờ đơn đang giữ hết hạn.', 'BOOKING_HOLD_EXISTS');
        const reg = await Registration.findOne({ _id: listing.registrationId, userId: listing.sellerId, status: 'PENDING_TRANSFER', 'logistics.hasCheckedIn': false, 'logistics.raceKitIssued': false }).session(session);
        assert(reg, 409, 'Ticket cannot be transferred.');
        // P24: vé còn mang phần giá trị là tiền khóa (chỉ dùng mua vé) thì người bán, ở tầng bán lại nào cũng vậy, nhận phần
        // tương ứng vẫn bị khóa; phần đó rời khỏi vé. Nếu không, bán vé trên marketplace thành đường đổi tiền khóa ra tiền
        // rút được (soát chuyên gia P24: bán rẻ cho người quen rồi người đó bán lại đủ giá).
        let ticketLocked = reg.payment.lockedValue;
        if (ticketLocked === undefined || ticketLocked === null) {
          const original = await Booking.findOne({ _id: reg.payment.bookingId, userId: listing.sellerId }).select('walletLockedUsed').session(session).lean();
          ticketLocked = original?.walletLockedUsed || 0;
        }
        sellerLocked = Math.min(listing.price, ticketLocked);
        reg.payment.lockedValue = ticketLocked - sellerLocked;
        reg.userId = req.userId;
        reg.runnerProfile = { ...profile, ...runnerDetails(profile, { required: true }) };
        if (profile.shirtSize) reg.logistics.shirtSize = profile.shirtSize;
        reg.qrToken = 'RF-' + crypto.randomBytes(24).toString('hex');
        reg.status = 'CONFIRMED';
        await reg.save({ session });
      }
      await changeBalance({ userId: req.userId, amount: listing.price, type: 'DEBIT', referenceType: 'MARKETPLACE', referenceId: listing._id, key: 'BUY-' + listing._id }, session);
      await changeBalance({ userId: listing.sellerId, amount: listing.price, type: 'CREDIT', referenceType: 'MARKETPLACE', referenceId: listing._id, key: 'SELL-' + listing._id, locked: sellerLocked }, session);
      listing.status = 'SOLD';
      listing.buyerId = req.userId;
      listing.soldAt = new Date();
      await listing.save({ session });
      return listing;
    });
    res.json({ listing: presentListing(listing), message: 'Thanh toán và chuyển quyền sở hữu thành công.' });
  } catch (error) { next(error); }
}
async function cancelListing(req, res, next) {
  try {
    await transaction(async session => {
      const listing = await MarketplaceListing.findOne({ _id: req.params.listingId, sellerId: req.userId }).session(session);
      assert(listing, 404, 'Listing not found.');
      if (listing.status === 'CANCELLED') return;
      assert(listing.status === 'ACTIVE', 409, 'Sold listing cannot be cancelled.');
      if (listing.listingType === 'BIB_TRANSFER') {
        const reg = await Registration.findOneAndUpdate({ _id: listing.registrationId, userId: req.userId, status: 'PENDING_TRANSFER' }, { status: 'CONFIRMED' }, { session });
        assert(reg, 409, 'Ticket ownership has changed.');
      }
      if (listing.image?.publicId) await queueImageRemoval([listing.image.publicId], session);
      listing.status = 'CANCELLED';
      await listing.save({ session });
    });
    res.json({ message: 'Đã hủy tin.' });
  } catch (error) { next(error); }
}
module.exports = { listListings, createListing, buyListing, cancelListing };

