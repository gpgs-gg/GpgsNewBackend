const Client = require("../models/client.model");
const Bed = require("../models/bed.model");
const User = require("../models/user.model");
const Property = require("../models/property.model");
const Booking = require("../models/newBooking.model");
const ClientVacationHistory = require("../models/clientVacationHistory.model");
const { recalculateRentHistory } = require("../services/rentHistory.service");
const { enableClientLogin } = require("../services/clientLogin.service");
const mongoose = require("mongoose");
const { createClientRentHistory } = require("../services/rentHistory.service");
const uploadFile = require("../services/uploadFile");

const ClientRentHistory = require("../models/clientRentHistory.model");
const { generateWorkLogs, createWorkLog } = require("../utils/worklog");
const calculateRentHistory = require("../utils/calculateRentHistory");
const batchInsert = require("../utils/batchInsert");
const clientRentHistoryModel = require("../models/clientRentHistory.model");
const getDaysCount = require("../utils/getDaysCount");
const Ticket = require("../models/ticket.model");

const monthNames = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// exports.createDummyClients = async (req, res) => {
//   try {
//     const clients = [];

//     for (let i = 1; i <= 20000; i++) {
//       clients.push({
//         propertyId: "6aa39f3cdcc10950de7a73a6",
//         bedId: "6aafe275cf5270d535e14096",
//         bookingId: "6aab8c15ccb2b3635afa7408",

//         stayType: "P. Booked",
//         status: "Booked",
//         isBookingCancelled: false,

//         fullName: `Dummy Client ${i}`,
//         whatsappNo: `9000${String(i).padStart(6, "0")}`,
//         callingNo: `9000${String(i).padStart(6, "0")}`,
//         emailId: `dummy${i}@gmail.com`,

//         monthlyRent: 8000,
//         depositAmount: 16000,
//         parkingCharges: 100,
//         processingFees: 500,

//         clientDoj: new Date("2026-06-15"),

//         totalAmount: 24600,
//         bookingAmount: 2000,
//         balanceAmount: 22600,

//         photo: [],
//         aadhaarCard: [],
//         pan: [],
//         collegeIdentification: [],
//         companyIdentification: [],
//         clientRentalAgreement: [],
//         clientPoliceNOC: [],
//         attachments: [],
//         bedHistory: [],
//         worklogs: [],
//       });
//     }

//     const result = await Client.insertMany(clients);

//     return res.status(200).json({
//       success: true,
//       message: `${result.length} Dummy Clients Created`,
//     });
//   } catch (err) {
//     console.error(err);
//     return res.status(500).json({
//       success: false,
//       message: err.message,
//     });
//   }
// };

const updateClientLatestRent = async (history) => {
  if (!history?.clientId) return;

  await Client.updateOne(
    { _id: history.clientId },
    {
      $set: {
        "latestRentHistory.historyId": history._id,
        "latestRentHistory.month": history.month,
        "latestRentHistory.year": history.year,
        "latestRentHistory.currentDue": Number(history.currentDue || 0),
      },
    },
  );
};

exports.createClientFromBooking = async (req, res) => {
  try {
    const { bookingId, narration, paidAmount } = req.body;

    const booking = await Booking.findById(bookingId);

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    const email = booking.emailId?.trim().toLowerCase();

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email is required.",
      });
    }

    const activeUser = await User.findOne({
      email,
      isActive: true,
    }).lean();

    if (activeUser) {
      return res.status(409).json({
        success: false,
        message:
          "An active account already exists with this email address, please change this email.",
      });
    }

    // =========================
    // REACTIVATE OLD CLIENTS
    // =========================
    const existingClients = await Client.find({
      bookingId,
    });

    if (existingClients.length > 0) {
      // Booking ki latest values client me update karo
      for (const client of existingClients) {
        if (client.stayType === "P. Booked") {
          client.bookingId = booking._id;
          client.fullName = booking.fullName;
          client.emailId = booking.emailId;
          client.callingNo = booking.callingNo;
          client.whatsappNo = booking.whatsappNo;
          client.propertyId = booking.propertyId;
          client.bedId = booking.bedId;
          client.processingFees = booking.processingFees;
          client.parkingCharges = booking.parkingCharges;
          client.monthlyRent = booking.monthlyRent;
          client.depositAmount = booking.depositAmount;
          client.totalAmount = booking.totalAmount;
          client.bookingAmount = paidAmount;
          client.balanceAmount = booking.balanceAmount;
          client.temporaryTotalAmount = booking.temporaryTotalAmount;
          client.clientDoj = booking.clientDoj;
          client.narration = narration;
          client.comments = booking.comments;
          client.loginEnabled = true;
          client.isBookingCancelled = false;
        }
        if (client.stayType === "T. Booked") {
          client.bookingId = booking._id;
          client.bookingType = booking?.bookingType;
          client.fullName = booking.fullName;
          client.emailId = booking.emailId;
          client.callingNo = booking.callingNo;
          client.whatsappNo = booking.whatsap;
          client.propertyId = booking.temporaryPropertyId;
          client.bedId = booking.temporaryBedId;
          client.monthlyRent = booking.temporaryMonthlyRent;
          client.temporaryParkingCharges = booking.temporaryParkingCharges;
          client.temporaryTotalAmount = booking.temporaryTotalAmount;
          client.clientDoj = booking.temporaryClientDoj;
          client.clientVacatingDate = booking.temporaryClientLastDate;
          client.noticeStartDate = booking.temporaryClientDoj;
          client.noticeLastDate = booking.temporaryClientLastDate;
          client.comments = booking.temporaryComments;
          client.loginEnabled = true;
          client.isBookingCancelled = false;
          client.narration = narration;
          client.bookingAmount = paidAmount;
        }
        await client.save();
        await createClientRentHistory(client, true);
      }
      await User.findOneAndUpdate(
        { bookingId },
        {
          $set: {
            isActive: true,
          },
        },
      );
      // PAYMENT VERIFICATION WORKLOG
      if (booking.loginEnabled === false) {
        booking.workLogs = booking.workLogs || [];

        booking.workLogs.push(
          createWorkLog({
            message: "Payment verification Changed From Pending to Verified",
            createdBy:
              req.body.updatedByName ||
              req.body.createdByName ||
              req.user?.name ||
              "system",
          }),
        );
      }
      booking.loginEnabled = true;
      booking.isCancelled = false;
      booking.cancelledDate = null;

      await booking.save();

      return res.status(200).json({
        success: true,
        message: "Client & Rent History updated successfully",
      });
    }

    // =========================
    // ALREADY BOOKED CHECK
    // =========================

    if (booking.loginEnabled && !booking.isCancelled) {
      return res.status(400).json({
        success: false,
        message: "This booking is already converted to client",
      });
    }

    const clientsToCreate = [];

    // =========================
    // PERMANENT BED CHECK
    // =========================

    if (booking.propertyId && booking.bedId) {
      const occupiedPermanentBed = await Client.findOne({
        propertyId: booking.propertyId,
        bedId: booking.bedId,
        isBookingCancelled: false,

        $or: [
          {
            noticeStartDate: {
              $exists: false,
            },
          },
          {
            noticeStartDate: null,
          },
        ],
      });

      if (occupiedPermanentBed) {
        return res.status(400).json({
          success: false,
          message: "Permanent bed is already occupied",
        });
      }

      clientsToCreate.push({
        stayType: "P. Booked",
        bookingId: booking._id,
        fullName: booking.fullName,
        emailId: booking.emailId,
        callingNo: booking.callingNo,
        whatsappNo: booking.whatsappNo,
        propertyId: booking.propertyId,
        bedId: booking.bedId,
        processingFees: booking.processingFees,
        parkingCharges: booking.parkingCharges,
        monthlyRent: booking.monthlyRent,
        depositAmount: booking.depositAmount,
        totalAmount: booking.totalAmount,
        bookingAmount: paidAmount,
        balanceAmount: booking.balanceAmount,
        temporaryTotalAmount: booking.temporaryTotalAmount,
        clientDoj: booking.clientDoj,
        narration: narration,
        // clientVacatingDate: booking.clientLastDate,
        // noticeStartDate: booking.clientDoj,
        // noticeLastDate: booking.clientLastDate,
        comments: booking.comments,
        loginEnabled: true,
        isBookingCancelled: false,
      });
    }

    // =========================
    // TEMPORARY BED CHECK
    // =========================

    if (booking.temporaryPropertyId && booking.temporaryBedId) {
      const occupiedTemporaryBed = await Client.findOne({
        propertyId: booking.temporaryPropertyId,
        bedId: booking.temporaryBedId,

        isBookingCancelled: false,

        $or: [
          {
            noticeStartDate: {
              $exists: false,
            },
          },
          {
            noticeStartDate: null,
          },
        ],
      });

      if (occupiedTemporaryBed) {
        return res.status(400).json({
          success: false,
          message: "Temporary bed is already occupied",
        });
      }

      clientsToCreate.push({
        stayType: "T. Booked",
        bookingId: booking._id,
        bookingType: booking?.bookingType,
        fullName: booking.fullName,
        emailId: booking.emailId,
        callingNo: booking.callingNo,
        whatsappNo: booking.whatsappNo,
        propertyId: booking.temporaryPropertyId,
        bedId: booking.temporaryBedId,
        monthlyRent: booking.temporaryMonthlyRent,
        temporaryParkingCharges: booking.temporaryParkingCharges,
        temporaryTotalAmount: booking.temporaryTotalAmount,
        clientDoj: booking.temporaryClientDoj,
        clientVacatingDate: booking.temporaryClientLastDate,
        noticeStartDate: booking.temporaryClientDoj,
        noticeLastDate: booking.temporaryClientLastDate,
        narration: narration,
        comments: booking.temporaryComments,
        loginEnabled: true,
        isBookingCancelled: false,
        bookingAmount: paidAmount,
      });
    }

    // =========================
    // CREATE CLIENTS
    // =========================

    const clients = await Client.insertMany(clientsToCreate);
    for (const client of clients) {
      await createClientRentHistory(client);
    }

    // booking.status = "Booked";
    // booking.isCancelled = false;
    // booking.cancelledDate = null;

    // PAYMENT VERIFICATION WORKLOG
    if (booking.loginEnabled === false) {
      booking.workLogs = booking.workLogs || [];

      booking.workLogs.push(
        createWorkLog({
          message: "Payment verification Changed From Pending to Verified",
          createdBy:
            req.body.updatedByName ||
            req.body.createdByName ||
            req.user?.name ||
            "system",
        }),
      );
    }

    await booking.save();

    // 👇 Direct service call
    await enableClientLogin(booking._id);

    return res.status(201).json({
      success: true,
      message: "Client created successfully",
      data: clients,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// exports.createClientFromBooking = async (
//   req,
//   res
// ) => {
//   try {
//     const { bookingId } = req.body;

//     const booking =
//       await Booking.findById(bookingId);

//     if (!booking) {
//       return res.status(404).json({
//         success: false,
//         message: "Booking not found",
//       });
//     }

//     // =========================
//     // REACTIVATE OLD CLIENTS
//     // =========================

//     const existingClients =
//       await Client.find({
//         bookingId,
//       });

//     if (existingClients.length > 0) {
//       await Client.updateMany(
//         { bookingId },
//         {
//           $set: {
//             loginEnabled: true,
//             isBookingCancelled: false,
//           },
//         }
//       );
//       await User.findOneAndUpdate(
//         { bookingId },
//         {
//           $set: {
//             isActive: true,
//           },
//         }
//       );
//       booking.loginEnabled = true;
//       booking.isCancelled = false;
//       booking.cancelledDate = null;

//       await booking.save();

//       return res.status(200).json({
//         success: true,
//         message:
//           "Existing clients reactivated successfully",
//       });
//     }

//     // =========================
//     // ALREADY BOOKED CHECK
//     // =========================

//     if (
//       booking.loginEnabled &&
//       !booking.isCancelled
//     ) {
//       return res.status(400).json({
//         success: false,
//         message:
//           "This booking is already converted to client",
//       });
//     }

//     const clientsToCreate = [];

//     // =========================
//     // PERMANENT BED CHECK
//     // =========================

//     if (
//       booking.propertyId &&
//       booking.bedId
//     ) {
//       const occupiedPermanentBed =
//         await Client.findOne({
//           propertyId: booking.propertyId,
//           bedId: booking.bedId,
//           isBookingCancelled: false,

//           $or: [
//             {
//               noticeStartDate: {
//                 $exists: false,
//               },
//             },
//             {
//               noticeStartDate: null,
//             },
//           ],
//         });

//       if (occupiedPermanentBed) {
//         return res.status(400).json({
//           success: false,
//           message:
//             "Permanent bed is already occupied",
//         });
//       }

//       clientsToCreate.push({
//         stayType: "P. Booked",
//         bookingId: booking._id,
//         fullName: booking.fullName,
//         emailId: booking.emailId,
//         callingNo: booking.callingNo,
//         whatsappNo: booking.whatsappNo,
//         propertyId: booking.propertyId,
//         bedId: booking.bedId,
//         processingFees: booking.processingFees,
//         parkingCharges: booking.parkingCharges,
//         monthlyRent: booking.monthlyRent,
//         depositAmount: booking.depositAmount,
//         totalAmount: booking.totalAmount,
//         bookingAmount: booking.bookingAmount,
//         balanceAmount: booking.balanceAmount,
//         temporaryTotalAmount: booking.temporaryTotalAmount,
//         clientDoj: booking.clientDoj,
//         clientVacatingDate: booking.clientLastDate,
//         noticeStartDate: booking.clientDoj,
//         noticeLastDate: booking.clientLastDate,
//         comments: booking.comments,
//         loginEnabled: true,
//         isBookingCancelled: false,
//       });
//     }

//     // =========================
//     // TEMPORARY BED CHECK
//     // =========================

//     if (
//       booking.temporaryPropertyId &&
//       booking.temporaryBedId
//     ) {
//       const occupiedTemporaryBed =
//         await Client.findOne({
//           propertyId:
//             booking.temporaryPropertyId,
//           bedId:
//             booking.temporaryBedId,

//           isBookingCancelled: false,

//           $or: [
//             {
//               noticeStartDate: {
//                 $exists: false,
//               },
//             },
//             {
//               noticeStartDate: null,
//             },
//           ],
//         });

//       if (occupiedTemporaryBed) {
//         return res.status(400).json({
//           success: false,
//           message:
//             "Temporary bed is already occupied",
//         });
//       }

//       clientsToCreate.push({
//         stayType: "T. Booked",
//         bookingId: booking._id,
//         fullName: booking.fullName,
//         emailId: booking.emailId,
//         callingNo: booking.callingNo,
//         whatsappNo: booking.whatsappNo,
//         propertyId: booking.temporaryPropertyId,
//         bedId: booking.temporaryBedId,
//         monthlyRent: booking.temporaryMonthlyRent,
//         temporaryParkingCharges: booking.temporaryParkingCharges,
//         temporaryTotalAmount: booking.temporaryTotalAmount,
//         clientDoj: booking.temporaryClientDoj,
//         clientVacatingDate: booking.temporaryClientLastDate,
//         noticeStartDate: booking.temporaryClientDoj,
//         noticeLastDate: booking.temporaryClientLastDate,
//         comments:
//           booking.temporaryComments,
//         loginEnabled: true,
//         isBookingCancelled: false,
//       });
//     }

//     // =========================
//     // CREATE CLIENTS
//     // =========================

//     const clients =
//       await Client.insertMany(
//         clientsToCreate
//       );
//     for (const client of clients) {
//       await createClientRentHistory(client);
//     }

//     // booking.status = "Booked";
//     // booking.isCancelled = false;
//     // booking.cancelledDate = null;

//     await booking.save();

//     // 👇 Direct service call
//     await enableClientLogin(booking._id);

//     return res.status(201).json({
//       success: true,
//       message:
//         "Client created successfully",
//       data: clients,
//     });
//   } catch (error) {
//     return res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };

exports.createClient = async (req, res) => {
  try {
    const {
      fullName,
      callingNo,
      propertyId,
      bedId,
      temporaryPropertyId,
      temporaryBedId,
      clientDoj,
      temporaryClientDoj,
      temporaryClientLastDate,
    } = req.body;

    if (!fullName || !callingNo) {
      return res.status(400).json({
        success: false,
        message: "Full Name and Calling No are required",
      });
    }

    const clientsToCreate = [];

    // =========================
    // PERMANENT CLIENT
    // =========================
    if (propertyId && bedId) {
      const property = await Property.findById(propertyId);

      if (!property) {
        return res.status(404).json({
          success: false,
          message: "Permanent property not found",
        });
      }

      const bed = await Bed.findOne({
        _id: bedId,
        propertyId,
      });

      if (!bed) {
        return res.status(404).json({
          success: false,
          message: "Permanent bed not found",
        });
      }

      clientsToCreate.push({
        ...req.body,
        propertyId,
        bedId,
        clientDoj: clientDoj || new Date(),
        isBookingStatus: false,
      });
    }

    // =========================
    // TEMPORARY CLIENT
    // =========================
    if (temporaryPropertyId && temporaryBedId) {
      const tempProperty = await Property.findById(temporaryPropertyId);

      if (!tempProperty) {
        return res.status(404).json({
          success: false,
          message: "Temporary property not found",
        });
      }

      const tempBed = await Bed.findOne({
        _id: temporaryBedId,
        propertyId: temporaryPropertyId,
      });

      if (!tempBed) {
        return res.status(404).json({
          success: false,
          message: "Temporary bed not found",
        });
      }

      clientsToCreate.push({
        ...req.body,

        propertyId: temporaryPropertyId,
        bedId: temporaryBedId,

        clientDoj: temporaryClientDoj,

        clientVacatingDate: temporaryClientLastDate,

        isBookingStatus: false,
      });
    }

    if (clientsToCreate.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid Permanent or Temporary bed found",
      });
    }

    const clients = await Client.insertMany(clientsToCreate);

    // Create current month rent history
    for (const client of clients) {
      await createClientRentHistory(client);
    }

    res.status(201).json({
      success: true,
      message: `${clients.length} client record(s) created successfully`,
      data: clients,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
// ======================================
// GET ALL CLIENTS
// ======================================

exports.getClients = async (req, res) => {
  try {
    // ================= Pagination =================
    const page = Math.max(parseInt(req.query.page) || 1, 1); // current page no.
    const limit = Math.max(parseInt(req.query.limit) || 10, 1); // no. of records per page
    const skip = (page - 1) * limit;

    // ================= Base Query =================
    const query = {};

    // ================= Global Search =================
    if (req.query.search?.trim()) {
      const search = req.query.search.trim();
      // search conditions if any field matches
      const searchConditions = [
        { fullName: { $regex: search, $options: "i" } },
        { callingNo: { $regex: search, $options: "i" } },
        { whatsappNo: { $regex: search, $options: "i" } },
        { emailId: { $regex: search, $options: "i" } },
        { occupation: { $regex: search, $options: "i" } },
        { organization: { $regex: search, $options: "i" } },
        { stayType: { $regex: search, $options: "i" } },
      ];

      // Search Property Collection
      const properties = await Property.find({
        $or: [
          {
            propertyCode: {
              $regex: search,
              $options: "i",
            },
          },
          {
            propertyLocation: {
              $regex: search,
              $options: "i",
            },
          },
        ],
      }).select("_id");

      if (properties.length) {
        searchConditions.push({
          propertyId: {
            $in: properties.map((p) => p._id),
          },
        });
      }

      // Search Bed Collection
      const bedQuery = {
        $or: [
          {
            roomNo: {
              $regex: search,
              $options: "i",
            },
          },
          {
            bedNo: {
              $regex: search,
              $options: "i",
            },
          },
        ],
      };

      // Numeric search
      // Numeric search
      if (search !== "" && Number.isFinite(Number(search))) {
        const number = Number(search);

        bedQuery.$or.push({ monthlyRent: number }, { depositAmount: number });
        // Client numeric search
        searchConditions.push(
          { parkingCharges: number },
          { "latestRentHistory.currentDue": number },
          { "fnf.currentDue": number },
        );
      }

      const beds = await Bed.find(bedQuery).select("_id");

      if (beds.length) {
        searchConditions.push({
          bedId: {
            $in: beds.map((b) => b._id),
          },
        });
      }

      if (!isNaN(search)) {
        searchConditions.push({
          parkingCharges: Number(search),
        })
      }

      query.$or = searchConditions;


    }

    // ======================================================
    // PART 2 STARTS HERE
    // (Backend Filters)
    // ======================================================
    // ================= Filters =================
    // Property
    if (req.query.propertyId) {
      if (!mongoose.Types.ObjectId.isValid(req.query.propertyId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid Property ID",
        });
      }

      query.propertyId = new mongoose.Types.ObjectId(req.query.propertyId);
    }
    // Property Location
    if (req.query.propertyLocation) {
      const properties = await Property.find({
        propertyLocation: req.query.propertyLocation,
      }).select("_id");

      query.propertyId = {
        $in: properties.map((p) => p._id),
      };
    }

    // Stay Type
    if (req.query.stayType) {
      query.stayType = req.query.stayType;
    }

    // ================= F&F Status =================
    if (req.query.fnfStatus === "F&F Closed") {
      query["fnf.status"] = "F&F Closed";
      query.isBookingCancelled = false;
    } else if (req.query.fnfStatus === "Cancelled") {
      query.isBookingCancelled = true;
    } else {
      // Default: hide F&F Closed and cancelled bookings
      query["fnf.status"] = {
        $nin: ["F&F Closed"],
      };
      query.isBookingCancelled = false;
    }

    // Login Enabled
    if (req.query.loginEnabled !== undefined && req.query.loginEnabled !== "") {
      query.loginEnabled = req.query.loginEnabled === "true";
    }

    // Booking Cancelled
    if (
      req.query.isBookingCancelled !== undefined &&
      req.query.isBookingCancelled !== ""
    ) {
      query.isBookingCancelled = req.query.isBookingCancelled === "true";
    } else if (
      req.query.clientStatus !== "Cancelled" &&
      req.query.fnfStatus !== "Cancelled"
    ) {
      query.isBookingCancelled = false;
    }

    if (
      req.query.isBookingCancelled !== undefined &&
      req.query.isBookingCancelled !== ""
    ) {
      query.isBookingCancelled = req.query.isBookingCancelled === "true";
    }

    // Room No
    if (req.query.roomNo) {
      const beds = await Bed.find({
        roomNo: req.query.roomNo,
      }).select("_id");

      query.bedId = {
        $in: beds.map((b) => b._id),
      };
    }

    // Bed No
    if (req.query.bedNo) {
      const beds = await Bed.find({
        bedNo: req.query.bedNo,
      }).select("_id");

      query.bedId = {
        $in: beds.map((b) => b._id),
      };
    }

    // ================= Monthly Rent =================

    if (req.query.monthlyRentMin || req.query.monthlyRentMax) {
      const bedQuery = {};

      bedQuery.monthlyRent = {};

      if (req.query.monthlyRentMin) {
        bedQuery.monthlyRent.$gte = Number(req.query.monthlyRentMin);
      }

      if (req.query.monthlyRentMax) {
        bedQuery.monthlyRent.$lte = Number(req.query.monthlyRentMax);
      }

      const beds = await Bed.find(bedQuery).select("_id");

      query.bedId = {
        $in: beds.map((b) => b._id),
      };
    }

    // ================= Deposit =================

    if (req.query.depositAmountMin || req.query.depositAmountMax) {
      const bedQuery = {};

      bedQuery.depositAmount = {};

      if (req.query.depositAmountMin) {
        bedQuery.depositAmount.$gte = Number(req.query.depositAmountMin);
      }

      if (req.query.depositAmountMax) {
        bedQuery.depositAmount.$lte = Number(req.query.depositAmountMax);
      }

      const beds = await Bed.find(bedQuery).select("_id");

      query.bedId = {
        $in: beds.map((b) => b._id),
      };
    }

    // ================= Parking Charges =================

    if (req.query.parkingChargesMin || req.query.parkingChargesMax) {
      query.parkingCharges = {};

      if (req.query.parkingChargesMin) {
        query.parkingCharges.$gte = Number(req.query.parkingChargesMin);
      }

      if (req.query.parkingChargesMax) {
        query.parkingCharges.$lte = Number(req.query.parkingChargesMax);
      }
    }

    // ================= Client DOJ =================

    if (req.query.clientDojFrom || req.query.clientDojTo) {
      query.clientDoj = {};

      if (req.query.clientDojFrom) {
        query.clientDoj.$gte = req.query.clientDojFrom;
      }

      if (req.query.clientDojTo) {
        query.clientDoj.$lte = req.query.clientDojTo;
      }
    }

    // ================= EB DOJ =================

    if (req.query.ebDojFrom || req.query.ebDojTo) {
      query.ebDoj = {};

      if (req.query.ebDojFrom) {
        query.ebDoj.$gte = req.query.ebDojFrom;
      }

      if (req.query.ebDojTo) {
        query.ebDoj.$lte = req.query.ebDojTo;
      }
    }

    // ================= Notice Start =================

    if (req.query.noticeStartDateFrom || req.query.noticeStartDateTo) {
      query.noticeStartDate = {};

      if (req.query.noticeStartDateFrom) {
        query.noticeStartDate.$gte = req.query.noticeStartDateFrom;
      }

      if (req.query.noticeStartDateTo) {
        query.noticeStartDate.$lte = req.query.noticeStartDateTo;
      }
    }

    // ================= Notice Last =================

    if (req.query.noticeLastDateFrom || req.query.noticeLastDateTo) {
      query.noticeLastDate = {};

      if (req.query.noticeLastDateFrom) {
        query.noticeLastDate.$gte = req.query.noticeLastDateFrom;
      }

      if (req.query.noticeLastDateTo) {
        query.noticeLastDate.$lte = req.query.noticeLastDateTo;
      }
    }

    // ================= Client Vacating =================

    if (req.query.clientVacatingDateFrom || req.query.clientVacatingDateTo) {
      query.clientVacatingDate = {};

      if (req.query.clientVacatingDateFrom) {
        query.clientVacatingDate.$gte = req.query.clientVacatingDateFrom;
      }

      if (req.query.clientVacatingDateTo) {
        query.clientVacatingDate.$lte = req.query.clientVacatingDateTo;
      }
    }

    // ================= Vacation 1 =================

    if (req.query.vacationStartDate1From || req.query.vacationStartDate1To) {
      query.vacationStartDate1 = {};

      if (req.query.vacationStartDate1From) {
        query.vacationStartDate1.$gte = req.query.vacationStartDate1From;
      }

      if (req.query.vacationStartDate1To) {
        query.vacationStartDate1.$lte = req.query.vacationStartDate1To;
      }
    }

    if (req.query.vacationLastDate1From || req.query.vacationLastDate1To) {
      query.vacationLastDate1 = {};

      if (req.query.vacationLastDate1From) {
        query.vacationLastDate1.$gte = req.query.vacationLastDate1From;
      }

      if (req.query.vacationLastDate1To) {
        query.vacationLastDate1.$lte = req.query.vacationLastDate1To;
      }
    }
    // ================= Client Status =================

    // ================= Client Status =================

    if (req.query.clientStatus) {
      const today = new Date().toISOString().split("T")[0];

      switch (req.query.clientStatus) {
        case "Cancelled":
          query.isBookingCancelled = true;
          break;

        case "Vacated":
          query.isBookingCancelled = false;

          query.clientVacatingDate = {
            $nin: ["", null],
            $lte: today,
          };
          break;

        case "Notice":
          query.isBookingCancelled = false;

          query.noticeStartDate = {
            $nin: ["", null],
          };

          query.$and = [
            {
              $or: [
                { clientVacatingDate: "" },
                { clientVacatingDate: null },
                { clientVacatingDate: { $gt: today } },
              ],
            },
          ];
          break;

        case "Active":
          query.isBookingCancelled = false;

          query.$and = [
            {
              $or: [
                { noticeStartDate: "" },
                { noticeStartDate: null },
                { noticeStartDate: { $exists: false } },
              ],
            },
            {
              $or: [
                { clientVacatingDate: "" },
                { clientVacatingDate: null },
                { clientVacatingDate: { $gt: today } },
              ],
            },
          ];
          break;
      }
    }
    // ================= Vacation 2 =================

    if (req.query.vacationStartDate2From || req.query.vacationStartDate2To) {
      query.vacationStartDate2 = {};

      if (req.query.vacationStartDate2From) {
        query.vacationStartDate2.$gte = req.query.vacationStartDate2From;
      }

      if (req.query.vacationStartDate2To) {
        query.vacationStartDate2.$lte = req.query.vacationStartDate2To;
      }
    }

    if (req.query.vacationLastDate2From || req.query.vacationLastDate2To) {
      query.vacationLastDate2 = {};

      if (req.query.vacationLastDate2From) {
        query.vacationLastDate2.$gte = req.query.vacationLastDate2From;
      }

      if (req.query.vacationLastDate2To) {
        query.vacationLastDate2.$lte = req.query.vacationLastDate2To;
      }
    }
    // ================= Count =================

    const totalRecords = await Client.countDocuments(query);
    // ==========================================
    // CLIENT SUMMARY AGGREGATION
    // ==========================================

    const summary = await Client.aggregate([
      {
        $match: {
          ...query,

          // Active clients only
          "fnf.status": { $ne: "F&F Closed" },
          isBookingCancelled: false,
        },
      },
      {
        $group: {
          _id: null,

          // Total Active Clients
          totalActiveClientCount: {
            $sum: 1,
          },

          // Total Monthly Rent
          monthlyRentTotalAmount: {
            $sum: {
              $ifNull: ["$monthlyRent", 0],
            },
          },

          // Total Deposit
          depositTotalAmount: {
            $sum: {
              $ifNull: ["$depositAmount", 0],
            },
          },

          // Total Current Due
          currentDueTotalAmount: {
            $sum: {
              $ifNull: ["$latestRentHistory.currentDue", 0],
            },
          },
        },
      },
    ]);

    const {
      totalActiveClientCount = 0,
      monthlyRentTotalAmount = 0,
      depositTotalAmount = 0,
      currentDueTotalAmount = 0,
    } = summary[0] || {};
    // ================= Data =================
    // ==========================================
    // DATA FETCH + PROPERTY-WISE BED NO SORTING
    // ==========================================

    let clients;

    if (req.query.propertyId) {
      // Fetch ALL matching clients of selected property
      const allPropertyClients = await Client.find(query)
        .populate("propertyId", "propertyCode propertyName propertyLocation")
        .populate(
          "bedId",
          "bedCode roomNo bedNo monthlyRent depositAmount freeEbAsPerBed acRoom"
        )
        .populate("bedHistory.propertyId", "propertyCode propertyName")
        .populate("bedHistory.bedId", "bedCode roomNo bedNo")
        .sort({ createdAt: -1 });

      // Sort complete property data by numeric Bed No
      allPropertyClients.sort((a, b) => {
        const bedNoA = Number(a.bedId?.bedNo);
        const bedNoB = Number(b.bedId?.bedNo);

        return (
          (Number.isNaN(bedNoA) ? Infinity : bedNoA) -
          (Number.isNaN(bedNoB) ? Infinity : bedNoB)
        );
      });

      // Apply pagination AFTER sorting
      clients = allPropertyClients.slice(skip, skip + limit);

    } else {
      // Normal pagination and sorting for all other cases
      clients = await Client.find(query)
        .populate("propertyId", "propertyCode propertyName propertyLocation")
        .populate(
          "bedId",
          "bedCode roomNo bedNo monthlyRent depositAmount freeEbAsPerBed acRoom"
        )
        .populate("bedHistory.propertyId", "propertyCode propertyName")
        .populate("bedHistory.bedId", "bedCode roomNo bedNo")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit);
    }
    // Pagination AFTER sorting
    const paginatedClients = clients.slice(skip, skip + limit);

    // ==========================================
    // GET VACATION HISTORY FOR CURRENT CLIENTS
    // ==========================================
    const clientIds = clients.map((client) => client._id);
    const vacations = await ClientVacationHistory.find({
      clientId: { $in: clientIds },
    }).lean();
    // ==========================================
    // CREATE VACATION MAP
    // ==========================================
    const vacationMap = new Map();

    vacations.forEach((vacation) => {
      const clientId = vacation.clientId.toString();

      if (!vacationMap.has(clientId)) {
        vacationMap.set(clientId, []);
      }

      vacationMap.get(clientId).push(vacation);
    });
    // ==========================================
    // Temporary Client -> Permanent Booking Details
    // ==========================================

    const bookingIds = [
      ...new Set(
        clients
          .filter(
            (client) => client.stayType === "T. Booked" && client.bookingId,
          )
          .map((client) => client.bookingId.toString()),
      ),
    ];

    const permanentClients = await Client.find({
      bookingId: { $in: bookingIds },
      stayType: "P. Booked",
      isBookingCancelled: false,
    })
      .populate("propertyId", "propertyCode propertyName propertyLocation")
      .populate("bedId", "bedCode roomNo bedNo monthlyRent depositAmount")
      .lean();

    const permanentMap = new Map();

    permanentClients.forEach((permanent) => {
      permanentMap.set(permanent.bookingId?.toString(), permanent);
    });

    const responseClients = clients.map((client) => {
      const data = client.toObject();
      // ==========================================
      // VACATION DATA
      // ==========================================
      const vacations = vacationMap.get(client._id.toString()) || [];

      data.vacations = vacations.map((vacation) => ({
        _id: vacation._id,
        month: vacation.month,
        year: vacation.year,
        vacationStartDate1: vacation.vacationStartDate1 || null,
        vacationLastDate1: vacation.vacationLastDate1 || null,
        vacationStartDate2: vacation.vacationStartDate2 || null,
        vacationLastDate2: vacation.vacationLastDate2 || null,
        vacationComments: vacation.vacationComments || [],
      }));

      if (client.stayType === "T. Booked" && client.bookingId) {
        const permanent = permanentMap.get(client.bookingId.toString());

        data.permanentBooking = permanent
          ? {
            clientId: permanent._id,

            propertyId: permanent.propertyId?._id,
            propertyCode: permanent.propertyId?.propertyCode,
            propertyName: permanent.propertyId?.propertyName,
            propertyLocation: permanent.propertyId?.propertyLocation,

            bedId: permanent.bedId?._id,
            bedCode: permanent.bedId?.bedCode,
            roomNo: permanent.bedId?.roomNo,
            bedNo: permanent.bedId?.bedNo,
            clientDoj: permanent?.clientDoj,
            monthlyRent: permanent.monthlyRent,
            depositAmount: permanent.depositAmount,
          }
          : null;
      }

      return data;
    });

    return res.status(200).json({
      success: true,
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit),
      hasNextPage: page < Math.ceil(totalRecords / limit),
      hasPrevPage: page > 1,
      count: clients.length,
      totalActiveClientCount,
      monthlyRentTotalAmount,
      depositTotalAmount,
      currentDueTotalAmount,
      data: responseClients,
    });
  } catch (error) {
    console.error("Get Clients Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ======================================
// GET SINGLE CLIENT
// ======================================

exports.getClientById = async (req, res) => {
  try {
    const client = await Client.findById(req.params.id)
      .populate("propertyId")
      .populate("bedId");

    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }

    res.status(200).json({
      success: true,
      data: client,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ======================================
// UPDATE CLIENT
// ======================================

// exports.updateClient = async (req, res) => {
//   try {
//     const client = await Client.findById(req.params.id);

//     if (!client) {
//       return res.status(404).json({
//         success: false,
//         message: "Client not found",
//       });
//     }

//     // Temporary -> Permanent
//     if (
//       client.stayType === "T. Booked" &&
//       req.body.stayType === "P. Booked"
//     ) {
//       // Same booking ka existing permanent client release karo
//       await Client.updateMany(
//         {
//           bookingId: client.bookingId,
//           stayType: "P. Booked",
//           isBookingCancelled: false,
//           _id: { $ne: client._id },
//         },
//         {
//           $set: {
//             isBookingCancelled: true,
//           },
//         }
//       );

//       // Notice fields clear karo
//       req.body.noticeStartDate = null;
//       req.body.noticeLastDate = null;
//       req.body.clientVacatedDate = null;
//     }

//     // Simple Update
//     Object.keys(req.body).forEach((key) => {
//       client[key] = req.body[key];
//     });

//     await client.save();

//     return res.status(200).json({
//       success: true,
//       message: "Client updated successfully",
//       data: client,
//     });
//   } catch (error) {
//     return res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };



const isEmptyDate = (value) => {
  return value === null || value === undefined || value === "";
};

const isValidDate = (value) => {
  if (isEmptyDate(value)) return false;

  const date = new Date(value);
  return !Number.isNaN(date.getTime());
};

const isNullToDate = (oldValue, newValue) => {
  return isEmptyDate(oldValue) && isValidDate(newValue);
};

const generateTicketId = async (session) => {
  const year = new Date().getFullYear();
  const prefix = `TKT-${year}-`;

  const lastTicket = await Ticket.findOne({
    ticketId: { $regex: `^${prefix}` },
  })
    .sort({ createdAt: -1, _id: -1 })
    .session(session || null);

  let nextNumber = 1;

  if (lastTicket?.ticketId) {
    const lastNumber = parseInt(lastTicket.ticketId.split("-").pop(), 10);
    if (!Number.isNaN(lastNumber)) {
      nextNumber = lastNumber + 1;
    }
  }

  return `${prefix}${String(nextNumber).padStart(4, "0")}`;
};




const getRedFlagTargetDate = (nld, cvd) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // NLD missing: Target Date = CVD
  if (!isValidDate(nld)) {
    return isValidDate(cvd) ? new Date(cvd) : null;
  }

  const nldDate = new Date(nld);
  nldDate.setHours(0, 0, 0, 0);

  const diffDays = Math.ceil(
    (nldDate - today) / (1000 * 60 * 60 * 24)
  );

  // Already within 15 days: Target Date = CVD
  if (diffDays <= 15) {
    return isValidDate(cvd) ? new Date(cvd) : null;
  }

  // More than 15 days: Target Date = NLD minus 15 days
  const targetDate = new Date(nldDate);
  targetDate.setDate(targetDate.getDate() - 15);
  targetDate.setHours(0, 0, 0, 0);

  return targetDate;
};


// Internal controller function - called from updateClient
const createNoticeTicket = async (client, oldData, session) => {
  const noticeFields = [
    {
      field: "noticeStartDate",
      label: "Notice Start Date (NSD)",
    },
    {
      field: "noticeLastDate",
      label: "Notice Last Date (NLD)",
    },
    {
      field: "clientVacatingDate",
      label: "Client Vacating Date (CVD)",
    },
  ];

  const newlyAddedDates = noticeFields.filter(({ field }) =>
    isNullToDate(oldData[field], client[field]),
  );

  // No date changed from empty to a valid date
  if (newlyAddedDates.length === 0) {
    return null;
  }

  const ticketId = await generateTicketId(session);

  const formatDate = (value) => {
    if (!isValidDate(value)) return "Not Added";

    return new Date(value).toLocaleDateString("en-IN");
  };

  const description = [
    "Automatic Notice Ticket Created",
    "",
    `Newly Added Notice Dates: ${newlyAddedDates
      .map((item) => item.label)
      .join(", ")}`,
    "",
    `Notice Start Date (NSD): ${formatDate(client.noticeStartDate)}`,
    `Notice Last Date (NLD): ${formatDate(client.noticeLastDate)}`,
    `Client Vacating Date (CVD): ${formatDate(client.clientVacatingDate)}`,
  ].join("\n");
  const bedId = client.bedId?._id || client.bedId;

  const bed = bedId
    ? await Bed.findById(bedId).select("roomNo bedNo")
    : null;
  const ticketData = {
    ticketId,
    propertyId: client.propertyId?._id || client.propertyId,

    dateCreated: new Date(),

    title: `Client Notice - ${client.fullName || ""}`,
    description,

    targetDate: isValidDate(client.clientVacatingDate)
      ? new Date(client.clientVacatingDate)
      : null,

    bedNo: client.bedId?.bedNo || bed?.bedNo || "",
    roomNo: client.bedId?.roomNo || bed?.roomNo || "",

    category: "Handover",
    department: "Sales",

    status: "Open",
    priority: "Medium",
    attachment: [{
      "url": "https://res.cloudinary.com/ondgytn6/image/upload/v1798538744/Tickets/TKT-2026-2926/deoygoytbnqhted484uw.pdf",
      "role": "Admin",
      "uploadedBy": "GPGS",
      "uploadedAt": "2026-12-29 03:35 PM",
      "_id": "6b3385f9e643a74c9dbed0d4"
    }],
    createdBy: "GPGS",
    createdByName: "GPGS",
  };

  const [ticket] = await Ticket.create([ticketData], {
    ...(session ? { session } : {}),
  });



  // ==========================================
  // AUTOMATIC RED FLAG TICKET CREATION
  // ==========================================

  const redFlagTargetDate = getRedFlagTargetDate(
    client.noticeLastDate,
    client.clientVacatingDate
  );

  // Check existing open Red Flag ticket to avoid duplicates
  const existingRedFlagTicket = await Ticket.findOne({
    title: `Red Flag - ${client.fullName || ""}`,
    category: "Red Flag",
    department: "Housekeeping",
    status: "Open",
  }).session(session || null);

  if (!existingRedFlagTicket) {
    const redFlagTicketId = await generateTicketId(session);

    const redFlagDescription = [
      "🚩Automatic Red Flag Ticket Created",
      "",
      "Please follow the Red Flag checklist carefully and ensure that every point is completed in detail and in a timely manner till the bed is booked"
    ].join("\n");

    const redFlagTicketData = {
      ticketId: redFlagTicketId,

      propertyId: client.propertyId?._id || client.propertyId,

      dateCreated: new Date(),

      title: `Red Flag - ${client.fullName || ""}`,

      description: redFlagDescription,

      targetDate: redFlagTargetDate,

      bedNo: client.bedId?.bedNo || bed?.bedNo || "",
      roomNo: client.bedId?.roomNo || bed?.roomNo || "",

      category: "Red Flag",
      department: "Housekeeping",
      attachment: [{
        "url": "https://res.cloudinary.com/ondgytn6/image/upload/v1798542683/Tickets/TKT-2026-0041/lsyybyh6qjk8ung6lbhx.pdf",
        "role": "Admin",
        "uploadedBy": "GPGS",
        "uploadedAt": "2026-12-29 04:41 PM",
        "_id": "6b33955be643a74c9dbf084b"
      }],

      status: "Open",
      priority: "Medium",

      createdBy: "GPGS",
      createdByName: "GPGS",
    };

    await Ticket.create([redFlagTicketData], {
      ...(session ? { session } : {}),
    });
  }

  // ==========================================
  // RED FLAG TICKET CREATION END
  // ==========================================


  return ticket;
};

exports.updateClient = async (req, res) => {
  try {
    const client = await Client.findById(req.params.id)
      .populate("propertyId", "propertyCode")
      .populate("bedId", "roomNo bedNo");

    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }
    // ============================================================
    // CAPTURE OLD CLIENT DATA
    // ============================================================
    // Why: generateWorkLogs needs the original document to compare
    // against the final updated document.
    const oldClientData = client.toObject();

    // Normalize populated references for worklog comparison
    oldClientData.propertyId =
      client.propertyId?._id?.toString() || client.propertyId?.toString();

    oldClientData.bedId =
      client.bedId?._id?.toString() || client.bedId?.toString();
    // Old Values
    const oldEmail = client.emailId;
    const oldFullName = client.fullName;
    // Old Values
    const oldData = {
      clientDoj: client.clientDoj,
      noticeStartDate: client.noticeStartDate,
      noticeLastDate: client.noticeLastDate,
      clientVacatingDate: client.clientVacatingDate,
      bedId: client.bedId?.toString(),
      monthlyRent: client.monthlyRent,
      depositAmount: client.depositAmount,
      stayType: client.stayType,
    };




    // ============================================================
    // CHECK BED AVAILABILITY WHEN EXISTING CVD IS EXTENDED
    // ============================================================

    const oldCVD = client.clientVacatingDate;
    const newCVD = req.body.clientVacatingDate;



    const getDateOnly = (value) => {
      if (!value) return null;

      const parts = String(value).trim().split("-").map(Number);

      if (parts.length !== 3 || parts.some(Number.isNaN)) {
        return null;
      }

      let day, month, year;

      if (parts[0] > 999) {
        // YYYY-MM-DD
        [year, month, day] = parts;
      } else {
        // DD-MM-YYYY
        [day, month, year] = parts;
      }

      if (!day || !month || !year) return null;

      const date = new Date(Date.UTC(year, month - 1, day));

      if (
        date.getUTCDate() !== day ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCFullYear() !== year
      ) {
        return null;
      }

      return date.getTime();
    };



    const oldCVDTime = getDateOnly(oldCVD);
    const newCVDTime = getDateOnly(newCVD);

    // Only check when an existing CVD is extended
    if (
      oldCVDTime !== null &&
      newCVDTime !== null &&
      newCVDTime > oldCVDTime
    ) {
      const extensionStart = oldCVDTime + 86400000;

      const bedId = client.bedId?._id || client.bedId;

      // Find other bookings on the same bed
      const otherClients = await Client.find({
        bedId,
        _id: { $ne: client._id },
        isBookingCancelled: { $ne: true },
      }).select("clientDoj clientVacatingDate");

      // Check overlapping booking dates
      const bedNotAvailable = otherClients.some((other) => {
        const otherDOJ = getDateOnly(other.clientDoj);
        const otherCVD = getDateOnly(other.clientVacatingDate);

        const bookingStart =
          otherDOJ !== null ? otherDOJ : Number.NEGATIVE_INFINITY;

        const bookingEnd =
          otherCVD !== null ? otherCVD : Number.POSITIVE_INFINITY;

        return (
          bookingStart <= newCVDTime &&
          bookingEnd >= extensionStart
        );
      });

      if (bedNotAvailable) {
        return res.status(409).json({
          success: false,
          noticeDisabled: true,
          message:
            "Bed is not available for the selected CVD extension period.",
        });
      }
    }



    // Temporary -> Permanent

    if (client.stayType === "T. Booked" && req.body.stayType === "P. Booked") {
      // Cancel future permanent booking
      await Client.updateMany(
        {
          bookingId: client.bookingId,
          stayType: "P. Booked",
          isBookingCancelled: false,
          _id: { $ne: client._id },
        },
        {
          $set: {
            isBookingCancelled: true,
          },
        },
      );

      req.body.noticeStartDate = null;
      req.body.noticeLastDate = null;
      req.body.clientVacatingDate = null;
    }

    // Permanent -> Temporary
    if (client.stayType === "P. Booked" && req.body.stayType === "T. Booked") {
      // Re-activate the cancelled permanent booking
      await Client.updateMany(
        {
          bookingId: client.bookingId,
          stayType: "P. Booked",
          isBookingCancelled: true,
          _id: { $ne: client._id },
        },
        {
          $set: {
            isBookingCancelled: false,
          },
        },
      );
    }
    // ================= FILE UPLOAD =================

    const getFiles = (key) => req.files?.[key] || [];
    const existingPhoto = req.body.photoExisting
      ? Array.isArray(req.body.photoExisting)
        ? req.body.photoExisting
        : [req.body.photoExisting]
      : [];
    const handoverFiles = getFiles("handoverAttachment");
    const existingAadhaarCard = req.body.aadhaarCardExisting
      ? Array.isArray(req.body.aadhaarCardExisting)
        ? req.body.aadhaarCardExisting
        : [req.body.aadhaarCardExisting]
      : [];

    const existingPan = req.body.panExisting
      ? Array.isArray(req.body.panExisting)
        ? req.body.panExisting
        : [req.body.panExisting]
      : [];

    const existingCollegeIdentification = req.body.collegeIdentificationExisting
      ? Array.isArray(req.body.collegeIdentificationExisting)
        ? req.body.collegeIdentificationExisting
        : [req.body.collegeIdentificationExisting]
      : [];

    const existingCompanyIdentification = req.body.companyIdentificationExisting
      ? Array.isArray(req.body.companyIdentificationExisting)
        ? req.body.companyIdentificationExisting
        : [req.body.companyIdentificationExisting]
      : [];

    const existingClientRentalAgreement = req.body.clientRentalAgreementExisting
      ? Array.isArray(req.body.clientRentalAgreementExisting)
        ? req.body.clientRentalAgreementExisting
        : [req.body.clientRentalAgreementExisting]
      : [];

    const existingClientPoliceNOC = req.body.clientPoliceNOCExisting
      ? Array.isArray(req.body.clientPoliceNOCExisting)
        ? req.body.clientPoliceNOCExisting
        : [req.body.clientPoliceNOCExisting]
      : [];

    // PHOTO
    if (getFiles("photo").length > 0) {
      const uploads = await Promise.all(
        getFiles("photo").map((file) =>
          uploadFile(
            file,
            `Clients Docs/${client?.propertyId?.propertyCode}/${client?.fullName}`,
          ),
        ),
      );
      client.photo = [...existingPhoto, ...uploads];
    } else {
      client.photo = existingPhoto;
    }

    // AADHAAR
    if (getFiles("aadhaarCard").length > 0) {
      const uploads = await Promise.all(
        getFiles("aadhaarCard").map((file) =>
          uploadFile(
            file,
            `Clients Docs/${client?.propertyId?.propertyCode}/${client?.fullName}`,
          ),
        ),
      );
      client.aadhaarCard = [...existingAadhaarCard, ...uploads];
    } else {
      client.aadhaarCard = existingAadhaarCard;
    }

    // PAN
    if (getFiles("pan").length > 0) {
      const uploads = await Promise.all(
        getFiles("pan").map((file) =>
          uploadFile(
            file,
            `Clients Docs/${client?.propertyId?.propertyCode}/${client?.fullName}`,
          ),
        ),
      );
      client.pan = [...existingPan, ...uploads];
    } else {
      client.pan = existingPan;
    }

    // COLLEGE ID
    if (getFiles("collegeIdentification").length > 0) {
      const uploads = await Promise.all(
        getFiles("collegeIdentification").map((file) =>
          uploadFile(
            file,
            `Clients Docs/${client?.propertyId?.propertyCode}/${client?.fullName}`,
          ),
        ),
      );
      client.collegeIdentification = [
        ...existingCollegeIdentification,
        ...uploads,
      ];
    } else {
      client.collegeIdentification = existingCollegeIdentification;
    }

    // COMPANY ID
    if (getFiles("companyIdentification").length > 0) {
      const uploads = await Promise.all(
        getFiles("companyIdentification").map((file) =>
          uploadFile(
            file,
            `Clients Docs/${client?.propertyId?.propertyCode}/${client?.fullName}`,
          ),
        ),
      );
      client.companyIdentification = [
        ...existingCompanyIdentification,
        ...uploads,
      ];
    } else {
      client.companyIdentification = existingCompanyIdentification;
    }

    // RENTAL AGREEMENT
    if (getFiles("clientRentalAgreement").length > 0) {
      const uploads = await Promise.all(
        getFiles("clientRentalAgreement").map((file) =>
          uploadFile(
            file,
            `Clients Docs/${client?.propertyId?.propertyCode}/${client?.fullName}`,
          ),
        ),
      );
      client.clientRentalAgreement = [
        ...existingClientRentalAgreement,
        ...uploads,
      ];
    } else {
      client.clientRentalAgreement = existingClientRentalAgreement;
    }

    // POLICE NOC
    if (getFiles("clientPoliceNOC").length > 0) {
      const uploads = await Promise.all(
        getFiles("clientPoliceNOC").map((file) =>
          uploadFile(
            file,
            `Clients Docs/${client?.propertyId?.propertyCode}/${client?.fullName}`,
          ),
        ),
      );
      client.clientPoliceNOC = [...existingClientPoliceNOC, ...uploads];
    } else {
      client.clientPoliceNOC = existingClientPoliceNOC;
    }
    // ===============================================
    const wasBookingCancelled = client.isBookingCancelled;

    // ===============================================
    // F&F HANDOVER ATTACHMENT
    // ===============================================

    const existingHandoverAttachments = Array.isArray(
      req.body.handoverAttachmentExisting,
    )
      ? req.body.handoverAttachmentExisting
      : req.body.handoverAttachmentExisting
        ? [req.body.handoverAttachmentExisting]
        : [];

    // ONLY update FNF when FNF data or handover files are actually sent
    if (req.body.fnf !== undefined || handoverFiles.length > 0) {
      let fnfData = {};

      if (req.body.fnf !== undefined) {
        try {
          fnfData =
            typeof req.body.fnf === "string"
              ? JSON.parse(req.body.fnf)
              : req.body.fnf;
        } catch (error) {
          return res.status(400).json({
            success: false,
            message: "Invalid F&F data",
          });
        }
      } else {
        // Keep existing FNF values
        fnfData = client.fnf?.toObject
          ? client.fnf.toObject()
          : client.fnf || {};
      }

      let finalHandoverAttachments = [...existingHandoverAttachments];

      if (handoverFiles.length > 0) {
        const uploads = await Promise.all(
          handoverFiles.map((file) =>
            uploadFile(
              file,
              `Clients Docs/${client?.propertyId?.propertyCode}/${client?.fullName}/FNF`,
            ),
          ),
        );

        finalHandoverAttachments = [...finalHandoverAttachments, ...uploads];
      }

      fnfData.handoverAttachment = finalHandoverAttachments;

      client.fnf = fnfData;
    }

    // ============================================================
    // CLEAR NOTICE DATES WHEN BOOKING IS CANCELLED
    // Applies to both Temporary and Permanent bookings
    // ============================================================

    if (
      client.isBookingCancelled === false &&
      req.body.isBookingCancelled === "true"
    ) {
      req.body.noticeStartDate = null;
      req.body.noticeLastDate = null;
      req.body.clientVacatingDate = null;
    }

    // Update Other Fields
    Object.keys(req.body).forEach((key) => {
      if (!key.endsWith("Existing") && key !== "fnf") {
        client[key] = req.body[key];
      }
    });

    // ============================================================
    // AUTOMATIC WORKLOG FOR EVERY CHANGED FIELD
    // ============================================================

    // Get the user who performed the update.
    // Why: Every automatic worklog must identify who changed the data.
    const user =
      req.body.updatedByName ||
      req.body.createdByName ||
      req.user?.name ||
      req.user?.Name ||
      "System";
    // Convert the final Client document into a plain object.
    // Why: At this point all normal fields, uploaded documents,
    // F&F data, bed changes, etc. have already been applied.
    const newClientData = client.toObject();

    // Normalize references for worklog comparison
    newClientData.propertyId =
      client.propertyId?._id?.toString() || client.propertyId?.toString();

    newClientData.bedId =
      client.bedId?._id?.toString() || client.bedId?.toString();

    // Generate worklogs by comparing the complete old Client
    // with the complete updated Client.
    // where every changed field gets its own worklog.
    const automaticWorkLogs = generateWorkLogs({
      oldData: oldClientData,
      newData: newClientData,
      createdBy: user,

      ignoredFields: [
        "newWorkLog",
        "worklogs",

        "_id",
        "createdAt",
        "updatedAt",
        "__v",
        "createdByName",
        "updatedByName",
        "photoExisting",
        "aadhaarCardExisting",
        "panExisting",
        "collegeIdentificationExisting",
        "companyIdentificationExisting",
        "clientRentalAgreementExisting",
        "clientPoliceNOCExisting",
        "handoverAttachmentExisting",
        "temporaryPropertyId",
        "temporaryBedId",
        "temporaryClientDoj",
        "temporaryClientLastDate",
        // FNF is handled separately
      ],
    });

    // Add all automatically generated field-change logs.
    client.worklogs.push(...automaticWorkLogs);
    // ============================================================
    // MANUAL WORKLOG
    // ============================================================
    // newWorkLog is a manually entered note from the user.
    // Why: Keep manual notes separate from automatic field changes.
    const newWorkLog = String(req.body.newWorkLog || "").trim();

    if (newWorkLog) {
      client.worklogs.push(
        createWorkLog({
          message: newWorkLog,
          createdBy: user,
        }),
      );
    }
    // Do not allow the frontend-only field to be saved as a Client field.
    delete req.body.newWorkLog;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        // ========================================================
        // SAVE CLIENT
        // ========================================================
        await client.save({ session });

        const createdTicket = await createNoticeTicket(
          client,
          oldData,
          session,
        );

        // if (createdTicket) {
        //   console.log("Automatic Ticket Created:", {
        //     ticketId: createdTicket.ticketId,
        //     category: createdTicket.category,
        //     department: createdTicket.department,
        //   });
        // }
        // ========================================================
        // UPDATE USER ACTIVE STATUS
        // ========================================================
        if (wasBookingCancelled !== client.isBookingCancelled) {
          if (client.isBookingCancelled === true) {
            const activeBooking = await Client.findOne({
              bookingId: client.bookingId,
              _id: { $ne: client._id },
              isBookingCancelled: false,
            }).session(session);

            // Inactive only when NO active booking exists
            await User.findOneAndUpdate(
              {
                bookingId: client.bookingId,
                role: "Client",
              },
              {
                $set: {
                  isActive: !!activeBooking,
                  ...(!activeBooking && { refreshToken: null }),
                },
              },
              { session },
            );
          } else {
            await User.findOneAndUpdate(
              {
                bookingId: client.bookingId,
                role: "Client",
              },
              {
                $set: {
                  isActive: true,
                },
              },
              { session },
            );
          }
        }
        // ========================================================
        // DEACTIVATE USER ONLY WHEN NO OTHER ACTIVE STAY EXISTS
        // ========================================================
        if (client.fnf?.status === "F&F Closed") {
          const otherActiveStay = await Client.findOne({
            bookingId: client.bookingId,
            _id: { $ne: client._id },
            isBookingCancelled: false,
            loginEnabled: true,
            stayType: "P. Booked",
            $or: [
              { "fnf.status": { $exists: false } },
              { "fnf.status": { $ne: "F&F Closed" } },
              { "fnf.status": null },
            ],
          }).session(session);

          if (!otherActiveStay) {
            await User.findOneAndUpdate(
              {
                bookingId: client.bookingId,
                role: "Client",
              },
              {
                $set: {
                  isActive: false,
                  refreshToken: null,
                },
              },
              { session },
            );
          }
        }
        // ========================================================
        // SYNC CLIENT NAME & EMAIL WITH USER
        // ONLY WHEN LOGIN IS ENABLED
        // ========================================================
        if (
          client.loginEnabled === true &&
          ((req.body.emailId !== undefined && req.body.emailId !== oldEmail) ||
            (req.body.fullName !== undefined &&
              req.body.fullName !== oldFullName))
        ) {
          const user = await User.findOne({
            bookingId: client.bookingId,
            role: "Client",
          }).session(session);

          if (user) {
            // Update ONLY User email
            if (
              req.body.emailId !== undefined &&
              req.body.emailId !== oldEmail
            ) {
              user.email = client.emailId;
            }

            // Update ONLY User name
            if (
              req.body.fullName !== undefined &&
              req.body.fullName !== oldFullName
            ) {
              user.name = client.fullName;
            }

            await user.save({ session });

            console.log("Client User name/email synchronized successfully");
          }
        }
      });
    } finally {
      await session.endSession();
    }

    const shouldRecalculate =
      oldData.clientDoj !== client.clientDoj ||
      oldData.noticeLastDate !== client.noticeLastDate ||
      oldData.clientVacatingDate !== client.clientVacatingDate ||
      oldData.bedId !== client.bedId?.toString() ||
      oldData.monthlyRent !== client.monthlyRent ||
      oldData.depositAmount !== client.depositAmount;

    const isTempToPermanent =
      oldData.stayType === "T. Booked" && req.body.stayType === "P. Booked";

    if (shouldRecalculate) {
      await recalculateRentHistory(client._id, isTempToPermanent);
    }

    return res.status(200).json({
      success: true,
      message: "Client updated successfully",
      data: client,
    });
  } catch (error) {
    console.error("Update Client Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// exports.updateClient = async (req, res) => {

//   try {
//     const client = await Client.findById(req.params.id);

//     if (!client) {
//       return res.status(404).json({
//         success: false,
//         message: "Client not found",
//       });
//     }

//     // Old Values
//     const oldData = {
//       clientDoj: client.clientDoj,
//       noticeLastDate: client.noticeLastDate,
//       clientVacatingDate: client.clientVacatingDate,
//       bedId: client.bedId?.toString(),
//       monthlyRent: client.monthlyRent,
//       depositAmount: client.depositAmount,
//       stayType: client.stayType,
//     };

//     // Temporary -> Permanent
//     if (
//       client.stayType === "T. Booked" &&
//       req.body.stayType === "P. Booked"
//     ) {
//       await Client.updateMany(
//         {
//           bookingId: client.bookingId,
//           stayType: "P. Booked",
//           isBookingCancelled: false,
//           _id: { $ne: client._id },
//         },
//         {
//           $set: {
//             isBookingCancelled: true,
//           },
//         }
//       );

//       req.body.noticeStartDate = null;
//       req.body.noticeLastDate = null;
//       req.body.clientVacatedDate = null;
//     }

//     // Update Client
//     Object.keys(req.body).forEach((key) => {
//       client[key] = req.body[key];
//     });

//     await client.save();

//     // Check if Rent History Recalculation Needed
//     const shouldRecalculate =
//       oldData.clientDoj !== client.clientDoj||
//       oldData.noticeLastDate !== client.noticeLastDate ||
//       oldData.clientVacatingDate !== client.clientVacatingDate ||
//       oldData.bedId !== client.bedId?.toString() ||
//       oldData.monthlyRent !== client.monthlyRent ||
//       oldData.depositAmount !== client.depositAmount;

//     if (shouldRecalculate) {
//       await recalculateRentHistory(client._id);
//     }

//     return res.status(200).json({
//       success: true,
//       message: "Client updated successfully",
//       data: client,
//     });
//   } catch (error) {
//     console.error("Update Client Error:", error);

//     return res.status(500).json({
//       success: false,
//       message: error.message,
//     });
//   }
// };

// ======================================
// DELETE CLIENT
// ======================================

exports.deleteClient = async (req, res) => {
  try {
    const client = await Client.findById(req.params.id);

    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }

    await client.deleteOne();

    res.status(200).json({
      success: true,
      message: "Client deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getNoticeClients = async (req, res) => {

  try {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.max(Number(req.query.limit) || 10, 1);
    const skip = (page - 1) * limit;
    // ==========================================
    // SORT
    // CVD FILTER ON  → CVD first, then NLD
    // CVD FILTER OFF → NLD first
    // ==========================================

    const sortQuery =
      req.query.hasCvd === "true"
        ? {
          //   propertyCode: 1,
          // bedNoSort: 1,
          clientVacatingDate: 1,
          noticeLastDate: 1,
          fullName: 1,
          _id: 1,
        }
        : {
          //   propertyCode: 1,
          // bedNoSort: 1,
          noticeLastDate: 1,
          fullName: 1,
          _id: 1,
        };
    // ==========================================
    // BUILD FILTER QUERY
    // ==========================================
    const filterQuery = {};

    // ==========================================
    // SEARCH
    // ==========================================
    if (req.query.search?.trim()) {
      const search = req.query.search.trim();

      filterQuery.$or = [
        {
          fullName: {
            $regex: search,
            $options: "i",
          },
        },
        {
          emailId: {
            $regex: search,
            $options: "i",
          },
        },
        {
          callingNo: {
            $regex: search,
            $options: "i",
          },
        },
        {
          whatsappNo: {
            $regex: search,
            $options: "i",
          },
        },
        {
          "property.propertyCode": {
            $regex: search,
            $options: "i",
          },
        },
      ];
    }

    // ==========================================
    // PROPERTY FILTER
    // ==========================================
    if (req.query.propertyId) {
      if (!mongoose.Types.ObjectId.isValid(req.query.propertyId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid propertyId",
        });
      }

      filterQuery.propertyId = new mongoose.Types.ObjectId(
        req.query.propertyId,
      );
    }

    // ==========================================
    // FNF STATUS FILTER
    // ==========================================
    if (req.query.fnfStatus?.trim()) {
      filterQuery["fnf.status"] = req.query.fnfStatus.trim();
    }

    // ==========================================
    // STAY TYPE FILTER
    // ==========================================
    if (req.query.stayType?.trim()) {
      filterQuery.stayType = req.query.stayType.trim();
    }

    // ==========================================
    // CVD FILTER
    // hasCvd=true => clientVacatingDate exists
    // ==========================================
    if (req.query.hasCvd === "true") {
      filterQuery.$expr = {
        $gt: [
          {
            $strLenCP: {
              $trim: {
                input: { $ifNull: ["$clientVacatingDate", ""] },
              },
            },
          },
          0,
        ],
      };
    }

    // ==========================================
    // AGGREGATION
    // ==========================================
    const result = await Client.aggregate([
      // ==========================================
      // ONLY NOTICE CLIENTS
      // ==========================================
      {
        $match: {
          isBookingCancelled: false,
          noticeLastDate: {
            $exists: true,
            $nin: [null, ""],
          },
          // Default: exclude F&F Closed.
          // When the F&F Closed button is active, show only closed clients.
          ...(req.query.fnfStatus?.trim() === "F&F Closed"
            ? { "fnf.status": "F&F Closed" }
            : { "fnf.status": { $ne: "F&F Closed" } }),
        },
      },

      // ==========================================
      // PROPERTY
      // ==========================================
      {
        $lookup: {
          from: "properties",
          localField: "propertyId",
          foreignField: "_id",
          as: "property",
        },
      },

      {
        $unwind: {
          path: "$property",
          preserveNullAndEmptyArrays: true,
        },
      },

      // ==========================================
      // SEARCH + FILTERS
      // ==========================================
      {
        $match: filterQuery,
      },

      // ==========================================
      // BED
      // ==========================================
      {
        $lookup: {
          from: "beds",
          localField: "bedId",
          foreignField: "_id",
          as: "bed",
        },
      },

      {
        $unwind: {
          path: "$bed",
          preserveNullAndEmptyArrays: true,
        },
      },

      // ==========================================
      // LATEST RENT HISTORY
      // ==========================================
      {
        $lookup: {
          from: "clientrenthistories",
          let: {
            clientId: "$_id",
          },

          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: ["$clientId", "$$clientId"],
                },
              },
            },

            {
              $sort: {
                year: -1,
                month: -1,
                createdAt: -1,
                _id: -1,
              },
            },

            {
              $limit: 1,
            },
          ],

          as: "latestRentHistory",
        },
      },

      {
        $unwind: {
          path: "$latestRentHistory",
          preserveNullAndEmptyArrays: true,
        },
      },

      // ==========================================
      // TOTAL PAID DEPOSIT
      // ==========================================
      {
        $lookup: {
          from: "clientrenthistories",
          let: {
            clientId: "$_id",
          },

          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: ["$clientId", "$$clientId"],
                },
              },
            },

            {
              $group: {
                _id: null,

                totalPaidDeposit: {
                  $sum: {
                    $convert: {
                      input: "$depositAmount",
                      to: "double",
                      onError: 0,
                      onNull: 0,
                    },
                  },
                },
              },
            },
          ],

          as: "depositSummary",
        },
      },

      // ==========================================
      // PROJECT
      // ==========================================
      {
        $project: {
          _id: 1,

          fullName: 1,
          emailId: 1,
          callingNo: 1,
          whatsappNo: 1,

          clientDoj: 1,
          noticeStartDate: 1,
          noticeLastDate: 1,
          clientVacatingDate: 1,

          stayType: 1,
          bookingType: 1,
          status: 1,
          isBookingCancelled: 1,

          propertyId: 1,
          propertyCode: "$property.propertyCode",

          bedId: "$bed._id",
          roomNo: "$bed.roomNo",
          bedNo: "$bed.bedNo",
          // Numeric Bed Sorting
          // bedNoSort: {
          //   $convert: {
          //     input: "$bed.bedNo",
          //     to: "double",
          //     onError: 999999999,
          //     onNull: 999999999,
          //   },
          // },

          // ========================================
          // FNF
          // ========================================
          fnf: {
            $mergeObjects: [
              {
                status: "",
                bankDetailReceived: "",
                fnfAmount: 0,
                remarks: "",
              },
              {
                $ifNull: ["$fnf", {}],
              },
              {
                // Put deposit + due inside fnf because
                // frontend is reading them from item.fnf
                totalPaidDeposit: {
                  $ifNull: [
                    {
                      $arrayElemAt: ["$depositSummary.totalPaidDeposit", 0],
                    },
                    0,
                  ],
                },

                currentDue: {
                  $convert: {
                    input: {
                      $ifNull: ["$latestRentHistory.currentDue", 0],
                    },
                    to: "double",
                    onError: 0,
                    onNull: 0,
                  },
                },
              },
            ],
          },

          // ========================================
          // LATEST RENT HISTORY
          // ========================================
          latestRentHistory: 1,
        },
      },

      // ==========================================
      // SORT
      // ==========================================
      {
        $sort: sortQuery,
      },

      // ==========================================
      // PAGINATION + COUNT + TOTALS
      // ==========================================
      {
        $facet: {
          data: [
            {
              $skip: skip,
            },
            {
              $limit: limit,
            },
          ],

          totalCount: [
            {
              $count: "count",
            },
          ],

          totalPaidDeposit: [
            {
              $group: {
                _id: null,

                total: {
                  $sum: {
                    $convert: {
                      input: "$fnf.totalPaidDeposit",
                      to: "double",
                      onError: 0,
                      onNull: 0,
                    },
                  },
                },
              },
            },
          ],
        },
      },
    ]);

    // ==========================================
    // RESULT
    // ==========================================
    const data = result[0]?.data || [];

    const totalCount = result[0]?.totalCount?.[0]?.count || 0;

    const totalPages = Math.ceil(totalCount / limit);

    const totalPaidDeposit = result[0]?.totalPaidDeposit?.[0]?.total || 0;

    return res.status(200).json({
      success: true,

      count: data.length,

      totalCount,

      totalPages,

      currentPage: page,

      limit,

      hasNextPage: page < totalPages,

      hasPreviousPage: page > 1,

      totalPaidDeposit,

      data,
    });
  } catch (error) {
    console.error("Get Notice Clients Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getClientsWithLatestRentHistory = async (req, res) => {
  try {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.max(Number(req.query.limit) || 10, 1);
    const skip = (page - 1) * limit;
    // Build filter query for aggregation
    const filterQuery = {};

    // Search
    if (req.query.search) {
      filterQuery.$or = [
        {
          "property.propertyCode": {
            $regex: req.query.search,
            $options: "i",
          },
        },
        {
          "property.propertyLocation": {
            $regex: req.query.search,
            $options: "i",
          },
        },
      ];
    }

    // Filters
    // Filters
    if (req.query.propertyId) {
      if (!mongoose.Types.ObjectId.isValid(req.query.propertyId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid propertyId",
        });
      }

      filterQuery.propertyId = new mongoose.Types.ObjectId(
        req.query.propertyId,
      );
    }

    if (req.query.propertyLocation) {
      filterQuery["property.propertyLocation"] = req.query.propertyLocation;
    }
    const clients = await Client.aggregate([
      {
        $match: {
          isBookingCancelled: false,
        },
      },

      {
        $lookup: {
          from: "properties",
          localField: "propertyId",
          foreignField: "_id",
          as: "property",
        },
      },

      {
        $unwind: {
          path: "$property",
          preserveNullAndEmptyArrays: true,
        },
      },
      // Apply search + filters AFTER property lookup
      {
        $match: filterQuery,
      },
      {
        $lookup: {
          from: "beds",
          localField: "bedId",
          foreignField: "_id",
          as: "bed",
        },
      },

      {
        $unwind: {
          path: "$bed",
          preserveNullAndEmptyArrays: true,
        },
      },

      {
        $lookup: {
          from: "rentnotreceivedcomments",
          localField: "_id",
          foreignField: "clientId",
          as: "rentNotReceivedComment",
        },
      },

      {
        $lookup: {
          from: "clientrenthistories",
          let: {
            clientId: "$_id",
          },
          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: ["$clientId", "$$clientId"],
                },
              },
            },

            {
              $sort: {
                year: -1,
                month: -1,
                createdAt: -1,
                _id: -1,
              },
            },

            {
              $limit: 1,
            },

            {
              $match: {
                $expr: {
                  $gt: [
                    {
                      $ifNull: ["$currentDue", 0],
                    },
                    0,
                  ],
                },
              },
            },
          ],
          as: "latestRentHistory",
        },
      },

      {
        $unwind: {
          path: "$latestRentHistory",
          preserveNullAndEmptyArrays: false,
        },
      },

      {
        $project: {
          _id: 1,

          fullName: 1,
          emailId: 1,
          callingNo: 1,
          whatsappNo: 1,

          propertyId: 1,

          propertyCode: "$property.propertyCode",

          bedId: "$bed._id",
          roomNo: "$bed.roomNo",
          bedNo: "$bed.bedNo",

          stayType: 1,

          // Client ka normal status
          status: "$fnf.status",
          rentDate: 1,
          clientDoj: 1,
          noticeStartDate: 1,
          noticeLastDate: 1,
          clientVacatingDate: 1,

          monthlyRent: 1,
          depositAmount: 1,

          rentNotReceivedComment: {
            $ifNull: [
              {
                $arrayElemAt: ["$rentNotReceivedComment", 0],
              },
              {
                _id: null,
                comments: [],
              },
            ],
          },

          latestRentHistory: {
            _id: "$latestRentHistory._id",

            month: "$latestRentHistory.month",
            monthName: "$latestRentHistory.monthName",
            year: "$latestRentHistory.year",

            startDate: "$latestRentHistory.startDate",
            endDate: "$latestRentHistory.endDate",

            monthlyRent: "$latestRentHistory.monthlyRent",

            daysCount: "$latestRentHistory.daysCount",

            rentDivider: "$latestRentHistory.rentDivider",

            totalRent: "$latestRentHistory.totalRent",

            totalReceived: "$latestRentHistory.totalReceived",

            currentDue: {
              $ifNull: ["$latestRentHistory.currentDue", 0],
            },

            paymentStatus: "$latestRentHistory.paymentStatus",

            ebAmt: "$latestRentHistory.ebAmt",

            flatEB: "$latestRentHistory.flatEB",

            adjEB: "$latestRentHistory.adjEB",

            adjAmt: "$latestRentHistory.adjAmt",

            processingFees: "$latestRentHistory.processingFees",

            parkingCharges: "$latestRentHistory.parkingCharges",

            depositAmount: "$latestRentHistory.depositAmount",

            depositAmountReceived: "$latestRentHistory.depositAmountReceived",
          },
        },
      },

      {
        $sort: {
          fullName: 1,
          _id: 1,
        },
      },

      // PAGINATION
      {
        $facet: {
          data: [
            {
              $skip: skip,
            },
            {
              $limit: limit,
            },
          ],

          totalCount: [
            {
              $count: "count",
            },
          ],

          totalCurrentDue: [
            {
              $group: {
                _id: null,
                total: {
                  $sum: {
                    $toDouble: {
                      $ifNull: ["$latestRentHistory.currentDue", 0],
                    },
                  },
                },
              },
            },
          ],
        },
      },
    ]);

    const result = clients[0] || {};

    const data = result.data || [];

    const totalCount = result.totalCount?.[0]?.count || 0;

    const totalCurrentDue = result.totalCurrentDue?.[0]?.total || 0;

    const totalPages = Math.ceil(totalCount / limit);

    return res.status(200).json({
      success: true,

      count: data.length,

      totalCount,

      totalPages,

      currentPage: page,

      limit,

      hasNextPage: page < totalPages,

      hasPreviousPage: page > 1,

      totalCurrentDue,

      data,
    });
  } catch (error) {
    console.error("Get Clients With Latest Rent History Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.generateSingleClientMonthlyRent = async (req, res) => {
  try {
    const { clientId } = req.params;
    const today = new Date();
    const month = today.getMonth() + 1;
    const year = today.getFullYear();
    const todayFilterDate = `${today.getFullYear()}-${String(
      today.getMonth() + 1,
    ).padStart(2, "0")}-01`;

    // const todayFilterDate = new Date().toISOString().split("T")[0];
    const clients = await Client.find({
      _id: clientId,
      isBookingCancelled: false,
      $or: [
        {
          $and: [
            {
              $or: [
                { noticeLastDate: { $exists: false } },
                { noticeLastDate: null },
                { noticeLastDate: "" },
              ],
            },
            {
              $or: [
                { clientVacatingDate: { $exists: false } },
                { clientVacatingDate: null },
                { clientVacatingDate: "" },
              ],
            },
          ],
        },

        {
          noticeLastDate: {
            $gte: todayFilterDate,
          },
        },

        {
          clientVacatingDate: {
            $gte: todayFilterDate,
          },
        },
      ],
    })
      .populate("bedId")
      .lean();

    const clientIds = clients.map((client) => client._id);
    const rentHistoryData = [];
    // Already Generated
    const existingHistory = await clientRentHistoryModel
      .find({
        month,
        year,
      })
      .select("clientId bedId")
      .lean();

    const existingHistorySet = new Set(
      existingHistory.map((x) => `${x.clientId}_${x.bedId}`),
    );
    // Previous Due
    const previousHistory = await ClientRentHistory.aggregate([
      {
        $match: {
          clientId: {
            $in: clientIds,
          },
        },
      },
      {
        $sort: {
          year: -1,
          month: -1,
          createdAt: -1,
          _id: -1,
        },
      },

      {
        $group: {
          _id: "$clientId",
          currentDue: {
            $first: "$currentDue",
          },
          latestMonth: {
            $first: "$month",
          },
          latestYear: {
            $first: "$year",
          },
          monthlyRent: {
            $first: "$monthlyRent",
          },
        },
      },
    ]);

    const dueMap = new Map();
    const latestHistoryMap = new Map();

    previousHistory.forEach((item) => {
      const clientId = String(item._id);

      dueMap.set(clientId, item.currentDue || 0);

      latestHistoryMap.set(clientId, {
        month: item.latestMonth,
        year: item.latestYear,
        monthlyRent: item.monthlyRent,
      });
    });

    for (const client of clients) {
      if (!client.bedId) continue;

      // Latest Rent History validation
      const latestHistory = latestHistoryMap.get(String(client._id));

      if (latestHistory) {
        const latestValue = latestHistory.year * 12 + latestHistory.month;

        const targetValue = year * 12 + month;

        // Latest history ke same ya usse purane month ko skip karo
        if (targetValue <= latestValue) {
          continue;
        }

        // Beech ka month missing hai toh current month generate mat karo
        if (targetValue !== latestValue + 1) {
          continue;
        }
      }
      const key = `${client._id}_${client.bedId._id}`;
      if (existingHistorySet.has(key)) {
        return res.status(409).json({
          success: true,
          message: `Already Exist for ${monthNames[month - 1]} ${year}`,
        });
      }
      const previousDue = dueMap.get(String(client._id)) || 0;

      // const monthlyRent = Number(client.monthlyRent || 0);
      const monthlyRent = Number(
        latestHistory?.monthlyRent ?? client.monthlyRent ?? 0,
      );

      const depositAmount = Number(client.depositAmount || 0);
      const processingFees = Number(client.processingFees || 0);

      const parkingCharges = Number(client.parkingCharges || 0);
      const noticeLastDate = client.noticeLastDate
        ? new Date(client.noticeLastDate)
        : null;
      const clientVacatingDate = client.clientVacatingDate
        ? new Date(client.clientVacatingDate)
        : null;
      // Billing month ka last date (31 ko 30 treat karna)
      const lastDay = new Date(year, month, 0).getDate();
      const monthEndDate = new Date(
        year,
        month - 1,
        lastDay === 31 ? 30 : lastDay,
      );
      let endDate;
      if (noticeLastDate && clientVacatingDate) {
        const lastDate =
          noticeLastDate > clientVacatingDate
            ? noticeLastDate
            : clientVacatingDate;
        endDate = lastDate > monthEndDate ? monthEndDate : lastDate;
      } else if (noticeLastDate || clientVacatingDate) {
        const lastDate = noticeLastDate || clientVacatingDate;
        endDate = lastDate > monthEndDate ? monthEndDate : lastDate;
      } else {
        endDate = monthEndDate;
      }
      let startDate;
      if (
        month === new Date(client.clientDoj).getMonth() + 1 &&
        year === new Date(client.clientDoj).getFullYear()
      ) {
        startDate = new Date(client.clientDoj);
      } else {
        startDate = new Date(year, month - 1, 1);
      }
      const daysCount = getDaysCount(startDate, endDate, month, year);

      const actualMonthDays = new Date(year, month, 0).getDate();

      const rentDivider = actualMonthDays === 31 ? 30 : actualMonthDays;

      const calculation = calculateRentHistory({
        monthlyRent,
        depositAmount: 0, // for every month
        daysCount,
        rentDivider,
        previousDue,
        ebAmt: 0,
        flatEB: 0,
        adjEB: 0,
        adjAmt: 0,
        processingFees: 0, // for every month
        parkingCharges,
        processingFeesReceived: 0,
        depositAmountReceived: 0,
        rentReceived: 0,
      });
      rentHistoryData.push({
        clientId: client._id,

        bookingId: client.bookingId || null,

        propertyId: client.propertyId,

        bedId: client.bedId._id,

        stayType: client.stayType,

        startDate,
        endDate,

        month,

        year,

        monthName: monthNames[month - 1],

        ...calculation,

        paymentComments: [],

        remarks: "",
      });
    }

    if (!rentHistoryData.length) {
      return res.status(200).json({
        success: true,
        insertedCount: 0,
        failedCount: 0,
        total: 0,
        message: "No Rent History Generated",
      });
    }
    const result = await batchInsert(ClientRentHistory, rentHistoryData, 500);

    // Latest generated rent history ko Client me update karo
    for (const rentData of rentHistoryData) {
      const latestHistory = await ClientRentHistory.findOne({
        clientId: rentData.clientId,
        month: rentData.month,
        year: rentData.year,
      })
        .sort({
          createdAt: -1,
          _id: -1,
        })
        .lean();

      if (latestHistory) {
        await updateClientLatestRent(latestHistory);
      }
    }

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("Generate Single Client Monthly Rent Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message || "Failed to generate rent history",
    });
  }
};

exports.generateMonthlyRent = async (req, res) => {
  try {
    const today = new Date();
    let month = today.getMonth() + 1;
    let year = today.getFullYear();

    const todayFilterDate = `${today.getFullYear()}-${String(
      today.getMonth() + 1,
    ).padStart(2, "0")}-01`;

    const clients = await Client.find({
      isBookingCancelled: false,
      $or: [
        {
          $and: [
            {
              $or: [
                { noticeLastDate: { $exists: false } },
                { noticeLastDate: null },
                { noticeLastDate: "" },
              ],
            },
            {
              $or: [
                { clientVacatingDate: { $exists: false } },
                { clientVacatingDate: null },
                { clientVacatingDate: "" },
              ],
            },
          ],
        },

        {
          noticeLastDate: {
            $gte: todayFilterDate,
          },
        },

        {
          clientVacatingDate: {
            $gte: todayFilterDate,
          },
        },
      ],
    })
      .populate("bedId")
      .lean();

    const clientIds = clients.map((client) => client._id);
    const rentHistoryData = [];
    // Already Generated
    const existingHistory = await ClientRentHistory.find({
      month,
      year,
    })
      .select("clientId bedId")
      .lean();
    const existingHistorySet = new Set(
      existingHistory.map((x) => `${x.clientId}_${x.bedId}`),
    );

    // Previous Due
    const previousHistory = await ClientRentHistory.aggregate([
      {
        $match: {
          clientId: {
            $in: clientIds,
          },
        },
      },
      {
        $sort: {
          year: -1,
          month: -1,
          createdAt: -1,
          _id: -1,
        },
      },
      {
        $group: {
          _id: "$clientId",
          currentDue: {
            $first: "$currentDue",
          },
          latestMonth: {
            $first: "$month",
          },
          latestYear: {
            $first: "$year",
          },
          monthlyRent: {
            $first: "$monthlyRent",
          },
        },
      },
    ]);

    const dueMap = new Map();
    const latestHistoryMap = new Map();

    previousHistory.forEach((item) => {
      const clientId = String(item._id);

      dueMap.set(clientId, item.currentDue || 0);

      latestHistoryMap.set(clientId, {
        month: item.latestMonth,
        year: item.latestYear,
      });
    });

    for (const client of clients) {
      if (!client.bedId) continue;

      // Latest Rent History validation
      const latestHistory = latestHistoryMap.get(String(client._id));

      if (latestHistory) {
        const latestValue = latestHistory.year * 12 + latestHistory.month;

        const targetValue = year * 12 + month;

        // Latest history ke same ya usse purane month ko skip karo
        if (targetValue <= latestValue) {
          continue;
        }

        // Beech ka month missing hai toh current month generate mat karo
        if (targetValue !== latestValue + 1) {
          continue;
        }
      }

      const key = `${client._id}_${client.bedId._id}`;
      if (existingHistorySet.has(key)) {
        continue;
      }
      const previousDue = dueMap.get(String(client._id)) || 0;

      // const monthlyRent = Number(client.monthlyRent || 0);

      const monthlyRent = Number(
        latestHistory?.monthlyRent ?? client.monthlyRent ?? 0,
      );

      const depositAmount = Number(client.depositAmount || 0);
      const processingFees = Number(client.processingFees || 0);

      const parkingCharges = Number(client.parkingCharges || 0);
      const noticeLastDate = client.noticeLastDate
        ? new Date(client.noticeLastDate)
        : null;
      const clientVacatingDate = client.clientVacatingDate
        ? new Date(client.clientVacatingDate)
        : null;
      // Billing month ka last date (31 ko 30 treat karna)
      const lastDay = new Date(year, month, 0).getDate();
      const monthEndDate = new Date(
        year,
        month - 1,
        lastDay === 31 ? 30 : lastDay,
      );
      let endDate;
      if (noticeLastDate && clientVacatingDate) {
        const lastDate =
          noticeLastDate > clientVacatingDate
            ? noticeLastDate
            : clientVacatingDate;
        endDate = lastDate > monthEndDate ? monthEndDate : lastDate;
      } else if (noticeLastDate || clientVacatingDate) {
        const lastDate = noticeLastDate || clientVacatingDate;
        endDate = lastDate > monthEndDate ? monthEndDate : lastDate;
      } else {
        endDate = monthEndDate;
      }
      let startDate;
      if (
        month === new Date(client.clientDoj).getMonth() + 1 &&
        year === new Date(client.clientDoj).getFullYear()
      ) {
        startDate = new Date(client.clientDoj);
      } else {
        startDate = new Date(year, month - 1, 1);
      }
      const daysCount = getDaysCount(startDate, endDate, month, year);

      const actualMonthDays = new Date(year, month, 0).getDate();

      const rentDivider = actualMonthDays === 31 ? 30 : actualMonthDays;

      const calculation = calculateRentHistory({
        monthlyRent,
        depositAmount: 0, // for every month
        daysCount,
        rentDivider,
        previousDue,
        ebAmt: 0,
        flatEB: 0,
        adjEB: 0,
        adjAmt: 0,
        processingFees: 0, // for every month
        parkingCharges,
        processingFeesReceived: 0,
        depositAmountReceived: 0,
        rentReceived: 0,
      });

      rentHistoryData.push({
        clientId: client._id,

        bookingId: client.bookingId || null,

        propertyId: client.propertyId,

        bedId: client.bedId._id,

        stayType: client.stayType,

        startDate,
        endDate,

        month,

        year,

        monthName: monthNames[month - 1],

        ...calculation,

        paymentComments: [],

        remarks: "",
      });
    }

    if (!rentHistoryData.length) {
      return res.status(200).json({
        success: true,
        insertedCount: 0,
        failedCount: 0,
        total: 0,
        message: "No Rent History Generated",
      });
    }

    const result = await batchInsert(ClientRentHistory, rentHistoryData, 500);

    // ----------------------------------
    // UPDATE CLIENT LATEST RENT HISTORY
    // ----------------------------------

    if (result.insertedCount > 0) {
      const generatedClientIds = rentHistoryData.map((item) => item.clientId);

      const generatedHistories = await ClientRentHistory.find({
        clientId: { $in: generatedClientIds },
        month,
        year,
      })
        .select("_id clientId month year currentDue createdAt")
        .sort({
          createdAt: -1,
          _id: -1,
        })
        .lean();

      const latestHistoryMap = new Map();

      for (const history of generatedHistories) {
        const clientId = String(history.clientId);

        if (!latestHistoryMap.has(clientId)) {
          latestHistoryMap.set(clientId, history);
        }
      }

      const clientBulkOperations = [];

      for (const history of latestHistoryMap.values()) {
        clientBulkOperations.push({
          updateOne: {
            filter: {
              _id: history.clientId,
            },
            update: {
              $set: {
                "latestRentHistory.historyId": history._id,
                "latestRentHistory.month": history.month,
                "latestRentHistory.year": history.year,
                "latestRentHistory.currentDue": Number(history.currentDue || 0),
              },
            },
          },
        });
      }

      if (clientBulkOperations.length > 0) {
        await Client.bulkWrite(clientBulkOperations, {
          ordered: false,
        });
      }
    }

    console.log("10. Client latestRentHistory UPDATED");

    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    console.error("Generate Monthly Rent Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to generate monthly rent",
      error: error.message,
    });
  }
};

exports.enableClientLoginController = async (req, res) => {
  try {
    const { bookingId } = req.params;

    const booking = await Booking.findById(bookingId);

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    await enableClientLogin(bookingId);

    return res.status(200).json({
      success: true,
      message: "Client login enabled successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


exports.getClientDocumentDashboardStats = async (req, res) => {
  try {
    // Match the default client visibility used by getClients.
    // This excludes cancelled bookings and F&F Closed clients.
    const matchQuery = {
      isBookingCancelled: false,
      "fnf.status": { $nin: ["F&F Closed"] },
    };
    const todayDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
    }).format(new Date());

    // Calculate next 30 days
    const next30Days = new Date(`${todayDate}T00:00:00.000Z`);

    next30Days.setUTCDate(next30Days.getUTCDate() + 30);

    const next30DaysDate = next30Days.toISOString().slice(0, 10);

    // Check whether a document array contains at least one non-empty file.
    const hasFiles = (field) => ({
      $let: {
        vars: {
          files: {
            $cond: [
              { $isArray: `$${field}` },
              `$${field}`,
              {
                $cond: [
                  {
                    $and: [
                      { $ne: [`$${field}`, null] },
                      { $ne: [`$${field}`, ""] },
                    ],
                  },
                  [`$${field}`],
                  [],
                ],
              },
            ],
          },
        },
        in: {
          $gt: [
            {
              $size: {
                $filter: {
                  input: "$$files",
                  as: "file",
                  cond: {
                    $ne: [
                      {
                        $trim: {
                          input: {
                            $convert: {
                              input: "$$file",
                              to: "string",
                              onError: "",
                              onNull: "",
                            },
                          },
                        },
                      },
                      "",
                    ],
                  },
                },
              },
            },
            0,
          ],
        },
      },
    });

    // Check whether a string date field is filled.
    const hasValue = (field) => ({
      $ne: [
        {
          $trim: {
            input: { $ifNull: [`$${field}`, ""] },
          },
        },
        "",
      ],
    });

    // Client Docs Status is considered submitted when it contains
    // at least one completed status.
    const hasClientDocsStatus = {
      $let: {
        vars: {
          statuses: {
            $cond: [
              { $isArray: "$clientDocsStatus" },
              "$clientDocsStatus",
              {
                $cond: [
                  {
                    $and: [
                      { $ne: ["$clientDocsStatus", null] },
                      { $ne: ["$clientDocsStatus", ""] },
                    ],
                  },
                  ["$clientDocsStatus"],
                  [],
                ],
              },
            ],
          },
        },
        in: {
          $gt: [
            {
              $size: {
                $filter: {
                  input: "$$statuses",
                  as: "status",
                  cond: {
                    $in: ["$$status", ["KYC Done", "AG Done", "P NOC Done"]],
                  },
                },
              },
            },
            0,
          ],
        },
      },
    };

    // Parent Docs Status is submitted when it is KYC Done.
    const hasParentDocsStatus = {
      $eq: ["$parentDocsStatus", "KYC Done"],
    };

    const sumIf = (condition) => ({
      $sum: { $cond: [condition, 1, 0] },
    });

    const stats = await Client.aggregate([
      {
        $match: matchQuery,
      },
      {
        $lookup: {
          from: "properties",
          localField: "propertyId",
          foreignField: "_id",
          as: "propertyDetails",
        },
      },
      {
        $unwind: {
          path: "$propertyDetails",
          preserveNullAndEmptyArrays: true,
        },
      },
      // Calculate document completion for each client.
      {
        $project: {
          client: {
            _id: "$_id",
            clientName: "$fullName", // Change according to your Client schema
            callingNo: "$callingNo", // Change according to your Client schema
            mobileNo: "$mobileNo", // Change according to your Client schema
            propertyCode: "$propertyDetails.propertyCode",
            agreementLastDate: "$agreementLastDate",
          },
          photo: hasFiles("photo"),
          aadhaarCard: hasFiles("aadhaarCard"),
          pan: hasFiles("pan"),

          collegeIdentification: {
            $or: [
              hasFiles("collegeIdentification"),
              hasFiles("companyIdentification"),
            ],
          },

          agreementStartDate: hasValue("agreementStartDate"),
          agreementLastDate: hasValue("agreementLastDate"),
          agreementExpired: {
            $and: [
              hasValue("agreementLastDate"),
              {
                $lt: [
                  { $substrBytes: ["$agreementLastDate", 0, 10] },
                  todayDate,
                ],
              },
              {
                $or: [
                  { $eq: [{ $ifNull: ["$clientVacatingDate", ""] }, ""] },
                  {
                    $gt: [
                      { $substrBytes: ["$clientVacatingDate", 0, 7] },
                      todayDate.slice(0, 7),
                    ],
                  },
                ],
              },
            ],
          },
          agreementUpcomingExpiry: {
            $and: [
              hasValue("agreementLastDate"),
              {
                $gte: [
                  { $substrBytes: ["$agreementLastDate", 0, 10] },
                  todayDate,
                ],
              },
              {
                $lte: [
                  { $substrBytes: ["$agreementLastDate", 0, 10] },
                  next30DaysDate,
                ],
              },
            ],
          },
          clientRentalAgreement: hasFiles("clientRentalAgreement"),
          clientPoliceNOC: hasFiles("clientPoliceNOC"),

          clientDocsStatus: hasClientDocsStatus,
          parentDocsStatus: hasParentDocsStatus,
        },
      },

      // Calculate dashboard totals.
      {
        $group: {
          _id: null,

          totalClients: { $sum: 1 },

          photoSubmitted: sumIf("$photo"),
          aadhaarSubmitted: sumIf("$aadhaarCard"),
          panSubmitted: sumIf("$pan"),
          collegeIdSubmitted: sumIf("$collegeIdentification"),
          agreementStartDateSubmitted: sumIf("$agreementStartDate"),
          agreementLastDateSubmitted: sumIf("$agreementLastDate"),
          rentalAgreementSubmitted: sumIf("$clientRentalAgreement"),
          policeNOCSubmitted: sumIf("$clientPoliceNOC"),
          clientDocsStatusSubmitted: sumIf("$clientDocsStatus"),
          parentDocsStatusSubmitted: sumIf("$parentDocsStatus"),
          expiredClients: sumIf("$agreementExpired"),
          upcomingExpiryClients: sumIf("$agreementUpcomingExpiry"),
          fullyCompleted: sumIf({
            $and: [
              "$photo",
              "$aadhaarCard",
              "$pan",
              "$collegeIdentification",
              "$agreementStartDate",
              "$agreementLastDate",
              "$clientRentalAgreement",
              "$clientPoliceNOC",
              "$clientDocsStatus",
              "$parentDocsStatus",
            ],
          }),
          // Collect client records for each document.
          photoClients: {
            $push: {
              submitted: "$photo",
              client: "$client",
            },
          },

          aadhaarClients: {
            $push: {
              submitted: "$aadhaarCard",
              client: "$client",
            },
          },

          panClients: {
            $push: {
              submitted: "$pan",
              client: "$client",
            },
          },

          collegeIdClients: {
            $push: {
              submitted: "$collegeIdentification",
              client: "$client",
            },
          },

          agreementStartDateClients: {
            $push: {
              submitted: "$agreementStartDate",
              client: "$client",
            },
          },

          agreementLastDateClients: {
            $push: {
              submitted: "$agreementLastDate",
              client: "$client",
            },
          },

          rentalAgreementClients: {
            $push: {
              submitted: "$clientRentalAgreement",
              client: "$client",
            },
          },

          policeNOCClients: {
            $push: {
              submitted: "$clientPoliceNOC",
              client: "$client",
            },
          },

          clientDocsStatusClients: {
            $push: {
              submitted: "$clientDocsStatus",
              client: "$client",
            },
          },

          parentDocsStatusClients: {
            $push: {
              submitted: "$parentDocsStatus",
              client: "$client",
            },
          },

          expiredClientList: {
            $push: {
              expired: "$agreementExpired",
              client: "$client",
            },
          },
          upcomingExpiryClientList: {
            $push: {
              upcoming: "$agreementUpcomingExpiry",
              client: "$client",
            },
          },
        },
      },
    ]);

    const result = stats[0] || {
      totalClients: 0,
      fullyCompleted: 0,
      photoSubmitted: 0,
      aadhaarSubmitted: 0,
      panSubmitted: 0,
      collegeIdSubmitted: 0,
      agreementStartDateSubmitted: 0,
      agreementLastDateSubmitted: 0,
      rentalAgreementSubmitted: 0,
      policeNOCSubmitted: 0,
      clientDocsStatusSubmitted: 0,
      parentDocsStatusSubmitted: 0,
    };

    const totalClients = result.totalClients;
    const completed = result.fullyCompleted;
    const remaining = totalClients - completed;
    const getClientLists = (clients = []) => {
      const submittedClients = [];
      const remainingClients = [];

      clients.forEach((item) => {
        if (item.submitted) {
          submittedClients.push(item.client);
        } else {
          remainingClients.push(item.client);
        }
      });

      return {
        submitted: submittedClients.length,
        remaining: remainingClients.length,
        submittedClients,
        remainingClients,
        total: clients.length,
      };
    };

    // Expired agreement clients
    const expiredClientList = (result.expiredClientList || [])
      .filter((item) => item.expired)
      .map((item) => item.client);
    const upcomingExpiryClientList = (result.upcomingExpiryClientList || [])
      .filter((item) => item.upcoming)
      .map((item) => item.client);
    const documents = [
      {
        name: "Photo",
        ...getClientLists(result.photoClients),
      },
      {
        name: "Aadhaar Card & PAN Card",
        ...getClientLists(result.aadhaarClients),
      },

      {
        name: "College ID / Company ID",
        ...getClientLists(result.collegeIdClients),
      },
      {
        name: "Agreement Start Date",
        ...getClientLists(result.agreementStartDateClients),
      },
      {
        name: "Agreement Last Date",
        ...getClientLists(result.agreementLastDateClients),
      },
      {
        name: "Client Rental Agreement",
        ...getClientLists(result.rentalAgreementClients),
      },
      {
        name: "Client Police NOC",
        ...getClientLists(result.policeNOCClients),
      },
      {
        name: "Client Docs Status",
        ...getClientLists(result.clientDocsStatusClients),
      },
      {
        name: "Parent Docs Status",
        ...getClientLists(result.parentDocsStatusClients),
      },
    ].map((doc) => ({
      ...doc,
      remaining: totalClients - doc.submitted,
      total: totalClients,
    }));

    return res.status(200).json({
      success: true,
      data: {
        totalClients,
        expiredClients: result.expiredClients,
        expiredClientList,
        upcomingExpiryClients: result.upcomingExpiryClients || 0,
        upcomingExpiryClientList,
        completed,
        remaining,
        completionPercentage: totalClients
          ? Number(((completed / totalClients) * 100).toFixed(2))
          : 0,
        documents,
      },
    });
  } catch (error) {
    console.error("Client Document Dashboard Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch client document dashboard statistics",
      error: error.message,
    });
  }
};



exports.exportClientsWithMissingDocuments = async (req, res) => {
  try {
    // =====================================
    // REQUIRED DOCUMENTS
    // =====================================
    const requiredDocuments = [
      { key: "photo", label: "Photo" },

      // Aadhaar OR PAN - Either one required
      {
        keys: ["aadhaarCard", "pan"],
        label: "Aadhaar Card / PAN Card",
        eitherOne: true,
      },

      // Company ID OR College ID - Either one required
      {
        keys: ["companyIdentification", "collegeIdentification"],
        label: "Company ID / College ID",
        eitherOne: true,
      },

      { key: "clientRentalAgreement", label: "Rental Agreement" },
      { key: "clientPoliceNOC", label: "Police NOC" },
    ];
    // =====================================
    // CURRENT DATE
    // =====================================

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // =====================================
    // FETCH ALL NON-CANCELLED CLIENTS
    // =====================================

    const clients = await Client.find({
      isBookingCancelled: { $ne: true },
    })
      .select(
        "fullName callingNo whatsappNo emailId stayType clientDoj ebDoj monthlyRent depositAmount parkingCharges photo aadhaarCard pan collegeIdentification companyIdentification clientRentalAgreement clientPoliceNOC propertyId bedId isBookingCancelled"
      )
      .populate("propertyId", "propertyCode propertyName propertyLocation")
      .populate("bedId", "roomNo bedNo bedCode")
      .lean();

    // =====================================
    // CHECK MISSING DOCUMENTS + AGREEMENT EXPIRY
    // =====================================

    const missingClients = clients
      .map((client) => {
        const missingDocuments = requiredDocuments
          .filter((doc) => {
            if (doc.eitherOne) {
              return !doc.keys.some((key) => {
                const value = client[key];

                return Array.isArray(value)
                  ? value.length > 0
                  : Boolean(value);
              });
            }

            const documents = client[doc.key];

            return !Array.isArray(documents) || documents.length === 0;
          })
          .map((doc) => doc.label);

        // =====================================
        // RENTAL AGREEMENT EXPIRY CHECK
        // =====================================

        const rentalAgreements = client.clientRentalAgreement;

        let isAgreementExpired = false;

        if (Array.isArray(rentalAgreements)) {
          isAgreementExpired = rentalAgreements.some((agreement) => {
            const endDate = agreement?.agreementEndDate;

            if (!endDate) return false;

            const parsedDate = new Date(endDate);

            if (isNaN(parsedDate.getTime())) return false;

            parsedDate.setHours(0, 0, 0, 0);

            return parsedDate < today;
          });
        }

        // Add expiry reason
        if (isAgreementExpired) {
          missingDocuments.push("Rental Agreement Expired");
        }

        return {
          ...client,
          missingDocuments,
          isAgreementExpired,
        };
      })
      .filter((client) => client.missingDocuments.length > 0);

    // =====================================
    // CSV ESCAPE FUNCTION
    // =====================================

    const escapeCSV = (value) => {
      if (value === null || value === undefined) {
        return '""';
      }

      const stringValue = String(value).replace(/"/g, '""');

      return `"${stringValue}"`;
    };

    // =====================================
    // CSV HEADERS
    // =====================================

    const headers = [
      "Client Name",
      "Calling Number",
      "Property Code",
      "Location",
      "Missing Documents",
      "Agreement Expired",
    ];

    // =====================================
    // CSV ROWS
    // =====================================

    const rows = missingClients.map((client) => [
      client.fullName,
      client.callingNo,
      client.propertyId?.propertyCode,
      client.propertyId?.propertyLocation,
      client.missingDocuments.join(", "),
      client.isAgreementExpired ? "Yes" : "No",
    ]);

    // =====================================
    // GENERATE CSV
    // =====================================

    const csv = [
      headers.map(escapeCSV).join(","),
      ...rows.map((row) =>
        row.map(escapeCSV).join(",")
      ),
    ].join("\n");

    // =====================================
    // DOWNLOAD CSV
    // =====================================

    const fileName = `GPGS_Missing_Client_Documents_${new Date().toISOString().split("T")[0]
      }.csv`;

    res.setHeader(
      "Content-Type",
      "text/csv; charset=utf-8"
    );

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${fileName}"`
    );

    // Excel UTF-8 support
    return res.send("\uFEFF" + csv);

  } catch (error) {
    console.error("Missing Documents Export Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

