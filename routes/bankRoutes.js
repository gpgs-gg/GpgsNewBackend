const express = require("express");
const router = express.Router();

const {
  sendBankDetailsOtp,
  updateBankDetails,
  getBankDetails,
  createBankDetails,
} = require("../controllers/bankDetailsController");

const { verifyJWT } = require("../middleware/verifyJWT");
router.post("/create-bank-details", verifyJWT, createBankDetails);
// OTP send
router.post(
  "/send-bank-otp",
  verifyJWT,
  sendBankDetailsOtp
);

// OTP verify + bank details update
router.put(
  "/update-bank-details",
  verifyJWT,
  updateBankDetails
);

// Bank details fetch
router.get(
  "/get-bank-details",
  verifyJWT,
  getBankDetails
);

module.exports = router;