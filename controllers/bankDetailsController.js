const crypto = require("crypto");

const BankDetails = require("../models/bankDetails.model");
const BankDetailsOtp = require("../models/bankDetailsOtp.model");
const { sendEmail } = require("../utils/mailer");

// OTP ko secret key se hash karna
const createOtpHash = (otp) => {
    return crypto
        .createHmac("sha256", process.env.OTP_SECRET)
        .update(otp)
        .digest("hex");
};

// OTP hash comparison
const compareOtpHash = (inputHash, storedHash) => {
    const inputBuffer = Buffer.from(inputHash, "hex");
    const storedBuffer = Buffer.from(storedHash, "hex");

    if (inputBuffer.length !== storedBuffer.length) {
        return false;
    }

    return crypto.timingSafeEqual(inputBuffer, storedBuffer);
};

// Bank account number encryption
const encryptAccountNumber = (accountNumber) => {
    const key = Buffer.from(process.env.BANK_ENCRYPTION_KEY, "hex");

    if (key.length !== 32) {
        throw new Error("BANK_ENCRYPTION_KEY must be a 32-byte hex key");
    }

    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

    let encrypted = cipher.update(accountNumber, "utf8", "hex");
    encrypted += cipher.final("hex");

    const authTag = cipher.getAuthTag();

    return [
        iv.toString("hex"),
        authTag.toString("hex"),
        encrypted,
    ].join(":");
};

// Bank account number decryption
const decryptAccountNumber = (encryptedData) => {
    const key = Buffer.from(process.env.BANK_ENCRYPTION_KEY, "hex");

    if (key.length !== 32) {
        throw new Error("BANK_ENCRYPTION_KEY must be a 32-byte hex key");
    }

    const [ivHex, authTagHex, encrypted] = encryptedData.split(":");

    const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        key,
        Buffer.from(ivHex, "hex")
    );

    decipher.setAuthTag(Buffer.from(authTagHex, "hex"));

    let decrypted = decipher.update(encrypted, "hex", "utf8");
    decrypted += decipher.final("utf8");

    return decrypted;
};

// Logged-in user ko configured bank admin email se match karna
const checkBankAdmin = (req, res) => {
    const adminEmail = process.env.BANK_ADMIN_EMAIL?.trim().toLowerCase();
    const loggedInEmail = "gopalspayingguestservices@gmail.com";

    if (!adminEmail) {
        res.status(500).json({
            success: false,
            message: "BANK_ADMIN_EMAIL is not configured",
        });
        return false;
    }

    if (!req.user?._id || !loggedInEmail || loggedInEmail !== adminEmail) {
        res.status(403).json({
            success: false,
            message: "You are not authorized to manage bank details",
        });
        return false;
    }

    return true;
};

// ========================================
// SEND BANK DETAILS OTP
// POST /api/bank/send-bank-otp
// ========================================

const sendBankDetailsOtp = async (req, res) => {
    try {
        if (!checkBankAdmin(req, res)) return;

        if (!process.env.OTP_SECRET) {
            return res.status(500).json({
                success: false,
                message: "OTP_SECRET is not configured",
            });
        }

        const email = req.user.email.trim().toLowerCase();

        // Purane unused OTP invalidate kar do
        await BankDetailsOtp.updateMany(
            {
                adminId: req.user._id,
                isUsed: false,
            },
            {
                $set: { isUsed: true },
            }
        );

        // Cryptographically secure 6-digit OTP
        const otp = crypto.randomInt(100000, 1000000).toString();

        const otpHash = createOtpHash(otp);

        // OTP 10 minute valid rahega
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

        await BankDetailsOtp.create({
            adminId: req.user._id,
            email,
            otpHash,
            expiresAt,
        });

        await sendEmail({
            to: email,
            subject: "GPGS Bank Details Update OTP",
            html: `
        <div style="font-family:Arial,sans-serif;max-width:500px;margin:auto;padding:20px;border:1px solid #ddd;border-radius:10px;">
          <h2 style="color:#1d4ed8;">GPGS Bank Details Verification</h2>

          <p>Your OTP for updating GPGS bank details is:</p>

          <h1 style="letter-spacing:8px;color:#111827;text-align:center;">
            ${otp}
          </h1>

          <p>This OTP is valid for <b>10 minutes</b>.</p>

          <p style="color:#dc2626;">
            Do not share this OTP with anyone.
          </p>

          <hr />

          <p style="font-size:12px;color:#6b7280;">
            If you did not request this OTP, please ignore this email.
          </p>
        </div>
      `,
        });

        return res.status(200).json({
            success: true,
            message: `OTP sent successfully to ${email}`,
        });
    } catch (error) {
        console.error("Send Bank OTP Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to send OTP",
        });
    }
};




const createBankDetails = async (req, res) => {
    try {
        if (!checkBankAdmin(req, res)) return;

        if (!process.env.OTP_SECRET || !process.env.BANK_ENCRYPTION_KEY) {
            return res.status(500).json({
                success: false,
                message: "Bank security environment variables are missing",
            });
        }

        const {
            otp,
            accountHolderName,
            bankName,
            accountNumber,
            ifscCode,
            branchName,
            upiId,
            key,
            location
        } = req.body;

        // Required fields validation
        if (
            !otp ||
            !accountHolderName?.trim() ||
            !bankName?.trim() ||
            !accountNumber?.trim() ||
            !ifscCode?.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Please fill all required bank details and OTP",
            });
        }

        const cleanOtp = String(otp).trim();
        const cleanAccountNumber = String(accountNumber).trim();
        const cleanIfsc = String(ifscCode).trim().toUpperCase();
        const email = req.user.email.trim().toLowerCase();

        if (!/^\d{6}$/.test(cleanOtp)) {
            return res.status(400).json({
                success: false,
                message: "Invalid OTP format",
            });
        }

        if (!/^[A-Za-z0-9]{6,30}$/.test(cleanAccountNumber)) {
            return res.status(400).json({
                success: false,
                message: "Invalid account number",
            });
        }

        if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
            return res.status(400).json({
                success: false,
                message: "Invalid IFSC code",
            });
        }

        const cleanKey = String(key || "").trim().toUpperCase();

        if (!["PRIMARY", "SECONDARY", "TERTIARY", "FOURTH", "FIFTH"].includes(cleanKey)) {
            return res.status(400).json({
                success: false,
                message: "Invalid bank account key",
            });
        }

        const existingBank = await BankDetails.findOne({
            key: cleanKey,
        });

        if (existingBank) {
            return res.status(409).json({
                success: false,
                message: "This bank account type already exists. Please update instead.",
            });
        }

        // Find latest valid OTP
        const otpRecord = await BankDetailsOtp.findOne({
            adminId: req.user._id,
            email,
            isUsed: false,
            expiresAt: { $gt: new Date() },
            attempts: { $lt: 3 },
        }).sort({ createdAt: -1 });

        if (!otpRecord) {
            return res.status(400).json({
                success: false,
                message: "OTP expired or not found. Please request a new OTP.",
            });
        }

        const enteredOtpHash = createOtpHash(cleanOtp);

        // Verify OTP
        if (!compareOtpHash(enteredOtpHash, otpRecord.otpHash)) {
            const updatedOtp = await BankDetailsOtp.findOneAndUpdate(
                {
                    _id: otpRecord._id,
                    isUsed: false,
                    expiresAt: { $gt: new Date() },
                    attempts: { $lt: 3 },
                },
                {
                    $inc: { attempts: 1 },
                },
                { new: true }
            );

            if (updatedOtp && updatedOtp.attempts >= 3) {
                await BankDetailsOtp.updateOne(
                    { _id: updatedOtp._id, isUsed: false },
                    { $set: { isUsed: true } }
                );
            }

            return res.status(400).json({
                success: false,
                message:
                    updatedOtp && updatedOtp.attempts >= 3
                        ? "Maximum OTP attempts reached. Please request a new OTP."
                        : "Incorrect OTP",
            });
        }

        // Atomically consume OTP
        const consumedOtp = await BankDetailsOtp.findOneAndUpdate(
            {
                _id: otpRecord._id,
                adminId: req.user._id,
                email,
                otpHash: enteredOtpHash,
                isUsed: false,
                expiresAt: { $gt: new Date() },
                attempts: { $lt: 3 },
            },
            {
                $set: { isUsed: true },
            },
            { new: true }
        );

        if (!consumedOtp) {
            return res.status(400).json({
                success: false,
                message: "OTP is expired or already used. Please request a new OTP.",
            });
        }

        // Encrypt account number
        const accountNumberEncrypted =
            encryptAccountNumber(cleanAccountNumber);

        const accountNumberLast4 = cleanAccountNumber.slice(-4);

        // Create primary bank details
        const bankDetails = await BankDetails.create({
            key: cleanKey,
            accountHolderName: accountHolderName.trim(),
            bankName: bankName.trim(),
            accountNumberEncrypted,
            accountNumberLast4,
            ifscCode: cleanIfsc,
            branchName: branchName?.trim() || "",
            upiId: upiId?.trim() || "",
            location: location?.trim() || "",
            updatedBy: req.user._id,
        });

        return res.status(201).json({
            success: true,
            message: "Bank details created successfully",
            data: {
                accountHolderName: bankDetails.accountHolderName,
                bankName: bankDetails.bankName,
                accountNumber: decryptAccountNumber(
                    bankDetails.accountNumberEncrypted
                ),
                ifscCode: bankDetails.ifscCode,
                branchName: bankDetails.branchName,
                upiId: bankDetails.upiId,
                updatedAt: bankDetails.updatedAt,
            },
        });

    } catch (error) {
        console.error("Create Bank Details Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create bank details",
        });
    }
};

// ========================================
// UPDATE BANK DETAILS WITH OTP
// PUT /api/bank/update-bank-details
// ========================================

const updateBankDetails = async (req, res) => {
    try {
        if (!checkBankAdmin(req, res)) return;

        if (!process.env.OTP_SECRET || !process.env.BANK_ENCRYPTION_KEY) {
            return res.status(500).json({
                success: false,
                message: "Bank security environment variables are missing",
            });
        }

        const {
            otp,
            accountHolderName,
            bankName,
            accountNumber,
            ifscCode,
            branchName,
            upiId,
        } = req.body;

        // Required fields validation
        if (
            !otp ||
            !accountHolderName?.trim() ||
            !bankName?.trim() ||
            !accountNumber?.trim() ||
            !ifscCode?.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Please fill all required bank details and OTP",
            });
        }

        const cleanOtp = String(otp).trim();
        const cleanAccountNumber = String(accountNumber).trim();
        const cleanIfsc = String(ifscCode).trim().toUpperCase();

        if (!/^\d{6}$/.test(cleanOtp)) {
            return res.status(400).json({
                success: false,
                message: "Invalid OTP format",
            });
        }

        if (!/^[A-Za-z0-9]{6,30}$/.test(cleanAccountNumber)) {
            return res.status(400).json({
                success: false,
                message: "Invalid account number",
            });
        }

        if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
            return res.status(400).json({
                success: false,
                message: "Invalid IFSC code",
            });
        }

        const email = req.user.email.trim().toLowerCase();

        // Latest valid OTP record
        const otpRecord = await BankDetailsOtp.findOne({
            adminId: req.user._id,
            email,
            isUsed: false,
            expiresAt: { $gt: new Date() },
            attempts: { $lt: 3 },
        }).sort({ createdAt: -1 });

        if (!otpRecord) {
            return res.status(400).json({
                success: false,
                message: "OTP expired or not found. Please request a new OTP.",
            });
        }

        const enteredOtpHash = createOtpHash(cleanOtp);

        // Wrong OTP
        if (!compareOtpHash(enteredOtpHash, otpRecord.otpHash)) {
            const updatedOtp = await BankDetailsOtp.findOneAndUpdate(
                {
                    _id: otpRecord._id,
                    isUsed: false,
                    expiresAt: { $gt: new Date() },
                    attempts: { $lt: 3 },
                },
                {
                    $inc: { attempts: 1 },
                },
                {
                    new: true,
                }
            );

            if (updatedOtp && updatedOtp.attempts >= 3) {
                await BankDetailsOtp.updateOne(
                    {
                        _id: updatedOtp._id,
                        isUsed: false,
                    },
                    {
                        $set: { isUsed: true },
                    }
                );
            }

            return res.status(400).json({
                success: false,
                message:
                    updatedOtp && updatedOtp.attempts >= 3
                        ? "Maximum OTP attempts reached. Please request a new OTP."
                        : "Incorrect OTP",
            });
        }

        // Correct OTP: atomically consume it.
        // Ek OTP ko dobara use nahi kiya ja sakta.
        const consumedOtp = await BankDetailsOtp.findOneAndUpdate(
            {
                _id: otpRecord._id,
                adminId: req.user._id,
                email,
                otpHash: enteredOtpHash,
                isUsed: false,
                expiresAt: { $gt: new Date() },
                attempts: { $lt: 3 },
            },
            {
                $set: { isUsed: true },
            },
            {
                new: true,
            }
        );

        if (!consumedOtp) {
            return res.status(400).json({
                success: false,
                message: "OTP is expired or already used. Please request a new OTP.",
            });
        }

        // Account number encrypt
        const accountNumberEncrypted =
            encryptAccountNumber(cleanAccountNumber);

        const accountNumberLast4 = cleanAccountNumber.slice(-4);

        // Single primary bank account create/update
        const bankDetails = await BankDetails.findOneAndUpdate(
            { key: "PRIMARY" },
            {
                $set: {
                    accountHolderName: accountHolderName.trim(),
                    bankName: bankName.trim(),
                    accountNumberEncrypted,
                    accountNumberLast4,
                    ifscCode: cleanIfsc,
                    branchName: branchName?.trim() || "",
                    upiId: upiId?.trim() || "",
                    updatedBy: req.user._id,
                },
            },
            {
                new: true,
                upsert: true,
                runValidators: true,
                setDefaultsOnInsert: true,
            }
        );

        return res.status(200).json({
            success: true,
            message: "Bank details updated successfully",
            data: {
                accountHolderName: bankDetails.accountHolderName,
                bankName: bankDetails.bankName,
                accountNumber: `XXXXXX${bankDetails.accountNumberLast4}`,
                ifscCode: bankDetails.ifscCode,
                branchName: bankDetails.branchName,
                upiId: bankDetails.upiId,
                updatedAt: bankDetails.updatedAt,
            },
        });
    } catch (error) {
        console.error("Update Bank Details Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to update bank details",
        });
    }
};

// ========================================
// GET BANK DETAILS
// GET /api/bank/get-bank-details
// ========================================


const getBankDetails = async (req, res) => {
    try {
        if (!checkBankAdmin(req, res)) return;

        const bankDetails = await BankDetails.find()
            .sort({ createdAt: 1 });

        if (!bankDetails || bankDetails.length === 0) {
            return res.status(200).json({
                success: true,
                message: "Bank details not added yet",
                data: [],
            });
        }

        const formattedBankDetails = bankDetails.map((bank) => ({
            _id: bank._id,
            key: bank.key,
            accountHolderName: bank.accountHolderName,
            bankName: bank.bankName,
            accountNumber: bank.accountNumberEncrypted
                ? decryptAccountNumber(bank.accountNumberEncrypted)
                : "",
            accountNumberLast4: bank.accountNumberLast4,
            ifscCode: bank.ifscCode,
            branchName: bank.branchName,
            upiId: bank.upiId,
            updatedAt: bank.updatedAt,
        }));

        return res.status(200).json({
            success: true,
            message: "Bank details fetched successfully",
            data: formattedBankDetails,
        });

    } catch (error) {
        console.error("Get Bank Details Error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch bank details",
        });
    }
};


module.exports = {
    sendBankDetailsOtp,
    updateBankDetails,
    getBankDetails,
    createBankDetails
};