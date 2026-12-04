const express = require("express");
const { verifyUserToken } = require("../middlewares/authMiddleware");
const {
  listListings,
  createListing,
  buyListing,
  cancelListing,
} = require("../controllers/marketplaceController");

const router = express.Router();

router.get("/", listListings);
const listingWrites = require('../middlewares/rateLimit')(12, 60_000, req => req.userId);
router.post("/", verifyUserToken, listingWrites, require('../middlewares/contentImageBody').contentImageBody, createListing);
router.post("/:listingId/buy", verifyUserToken, buyListing);
router.delete("/:listingId", verifyUserToken, cancelListing);

module.exports = router;
