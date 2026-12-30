const express = require("express");
const {
  register,
  login
} = require("../controllers/authController");
const authenticate = require("../middleware/authMiddleware");
const {
  getMyProfile,
  updateMyProfile,
  changeMyPassword
} = require("../controllers/profileController");

const router = express.Router();
const { rateLimit } = require("express-rate-limit");

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

const registrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

router.post("/register", registrationLimiter, register);
router.post("/login", authLimiter, login);

// Authenticated account management.
router.get("/me", authenticate, getMyProfile);
router.patch("/me", authenticate, updateMyProfile);
router.patch("/change-password", authenticate, changeMyPassword);

module.exports = router;
