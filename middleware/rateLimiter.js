
const { rateLimit, ipKeyGenerator } = require("express-rate-limit");

// 1. Authenticated user limiter
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,

  keyGenerator: (req) => {
    if (req.user?._id) {
      return `user_${req.user._id.toString()}`;
    }

    return `ip_${ipKeyGenerator(req.ip)}`;
  },

  standardHeaders: "draft-8",
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },

  skip: (req) => req.method === "OPTIONS",
});

// 2. Login limiter
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,

  standardHeaders: "draft-8",
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many login attempts. Please try again later.",
  },
});

// 3. Public API limiter
const publicApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,

  standardHeaders: "draft-8",
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },
});

module.exports = {
  apiLimiter,
  loginLimiter,
  publicApiLimiter,
};
