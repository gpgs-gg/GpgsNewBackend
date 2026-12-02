const ClientRentHistory = require("../models/clientRentHistory.model");
const Client = require("../models/client.model");
const Property = require("../models/property.model");
const Bed = require("../models/bed.model");
const calculateRentHistory = require("../utils/calculateRentHistory");
const { format } = require("@fast-csv/format");
const PDFDocument = require("pdfkit");
// const getDaysCount = require("../utils/getDaysCount");
const { generateWorkLogs, createWorkLog } = require("../utils/worklog");

// exports.getClientCompleteRentHistory = async (req, res) => {
//   try {
//     const { clientId } = req.params;

//     const history = await ClientRentHistory.find({
//       clientId,
//     })
//       .populate("clientId", "fullName callingNo")
//       .populate("propertyId", "propertyName")
//       .populate("bedId", "bedNo roomNo monthlyRent")
//       .sort({
//         year: 1,
//         month: 1,
//       });

//     if (!history.length) {
//       return res.status(404).json({
//         success: false,
//         message: "No rent history found.",
//       });
//     }

//     return res.status(200).json({
//       success: true,
//       totalRecords: history.length,
//       data: history,
//     });
//   } catch (error) {
//     console.error("Get Client Rent History Error:", error);

//     return res.status(500).json({
//       success: false,
//       message: error.message,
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
        "latestRentHistory.currentDue": Number(
          history.currentDue || 0
        ),
      },
    }
  );
};

exports.getClientRentHistory = async (req, res) => {
  try {
    const { clientId, propertyId, month, year, search } = req.query;

    const filter = {};

    // Direct filters
    if (clientId) filter.clientId = clientId;
    if (propertyId) filter.propertyId = propertyId;
    if (month) filter.month = Number(month);
    if (year) filter.year = Number(year);

    // Search filter
    if (search?.trim()) {
      const keyword = search.trim();
      console.log()
      const [clients, properties, beds] = await Promise.all([
        Client.find({
          $or: [
            { fullName: { $regex: keyword, $options: "i" } },
            { callingNo: { $regex: keyword, $options: "i" } },
          ],
        }).select("_id"),

        Property.find({
          propertyCode: { $regex: keyword, $options: "i" },
        }).select("_id"),

        Bed.find({
          $or: [
            { roomNo: { $regex: keyword, $options: "i" } },
            { bedNo: { $regex: keyword, $options: "i" } },
          ],
        }).select("_id"),
      ]);

      const searchConditions = [
        { clientId: { $in: clients.map((item) => item._id) } },
        { propertyId: { $in: properties.map((item) => item._id) } },
        { bedId: { $in: beds.map((item) => item._id) } },
        { monthName: { $regex: keyword, $options: "i" } },
        { paymentStatus: { $regex: keyword, $options: "i" } },
        { "paymentComments.comment": { $regex: keyword, $options: "i" } },
        { remarks: { $regex: keyword, $options: "i" } },
      ];

      // Numeric search
      if (!isNaN(keyword)) {
        const number = Number(keyword);
        searchConditions.push(
          { year: number },
          { month: number },
          { currentDue: number },
          { totalReceived: number },
          { totalReceivable: number },
          { monthlyRent: number }
        );
      }
      filter.$or = searchConditions;
    }

    const rentHistory = await ClientRentHistory.find(filter)
      .populate("clientId", "fullName callingNo clientDoj")
      .populate("propertyId","propertyCode utility.ebStartCycle utility.ebEndCycle")
      .populate("bedId", "bedNo roomNo")
      .sort({
        year: -1,
        month: -1,
        createdAt: -1,
      })
      .lean();

    return res.status(200).json({
      success: true,
      count: rentHistory.length,
      data: rentHistory,
    });
  } catch (error) {
    console.error("getClientRentHistory error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch client rent history.",
      error: error.message,
    });
  }
};

exports.getClientRentHistoryById = async (req, res) => {

  try {
    const { id } = req.params;

    const history = await ClientRentHistory.findById(id)
      .populate("clientId", "fullName callingNo clientDoj isBookingCancelled")
      .populate("propertyId", "propertyCode")
      .populate("bedId", "bedNo roomNo");

    if (!history) {
      return res.status(404).json({
        success: false,
        message: "Rent history not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: history,
    });
  } catch (error) {
    console.error("Get Rent History By Id Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getClientRentHistoryByBookingId = async (req, res) => {
  try {
    const { bookingId } = req.params;

    // Booking ke sabhi clients
    const clients = await Client.find({ bookingId }).select("_id");

    if (!clients.length) {
      return res.status(404).json({
        success: false,
        message: "No clients found for this booking.",
      });
    }

    const clientIds = clients.map((c) => c._id);

    // Sabhi rent history
    const histories = await ClientRentHistory.find({
      clientId: { $in: clientIds },
    })
      .populate("clientId", "fullName callingNo clientDoj stayType fnf isBookingCancelled")
      .populate("propertyId", "propertyCode propertyLocation")
      .populate("bedId", "bedNo roomNo")
      .sort({
        year: -1,
        month: -1,
        createdAt: -1,
      });

    return res.status(200).json({
      success: true,
      count: histories.length,
      data: histories,
    });
  } catch (error) {
    console.error(
      "Get Rent History By BookingId Error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};



exports.createClientRentHistory = async (client) => {
  try {
    // Bed Details
    const bed = await Bed.findById(client.bedId).lean();

    if (!bed) {
      throw new Error("Bed not found.");
    }

    // Duplicate Check
    const month = new Date().getMonth() + 1;
    const year = new Date().getFullYear();

    const alreadyExists = await ClientRentHistory.findOne({
      clientId: client._id,
      month,
      year,
    });

    if (alreadyExists) {
      return alreadyExists;
    }

    // Previous Due
    const lastHistory = await ClientRentHistory.findOne({
      clientId: client._id,
    }).sort({
      year: -1,
      month: -1,
      createdAt: -1,
    });

    const previousDue = lastHistory?.currentDue || 0;

    // Charges
    const rentAmt = Number(bed.monthlyRent || 0);
    const ebAmt = 0;
    const flatEB = 0;
    const adjEB = 0;
    const adjAmt = 0;
    const processingFees = 0;

    // ==========================================
    // Create time received amount
    // ==========================================
    const totalReceived = Number(client.totalReceived || 0);

    // ==========================================
    // Total Received History
    // ==========================================
    const totalReceivedHistory =
      totalReceived !== 0
        ? [
          {
            amount: totalReceived,
            date: new Date(),
          },
        ]
        : [];

    // Final Calculation
    const totalReceivable =
      previousDue +
      rentAmt +
      ebAmt +
      flatEB +
      processingFees -
      adjAmt -
      adjEB;

    const currentDue =
      totalReceivable - totalReceived;

    const paymentStatus =
      currentDue <= 0
        ? "Paid"
        : "Pending";

    // Create History
    const history = await ClientRentHistory.create({
      clientId: client._id,

      bookingId: client.bookingId || null,

      propertyId: client.propertyId,

      bedId: client.bedId,

      stayType: client.stayType,

      month,

      year,

      monthName: new Date().toLocaleString(
        "default",
        {
          month: "long",
        }
      ),

      rentAmt,

      ebAmt,

      flatEB,

      adjEB,

      adjAmt,

      processingFees,

      previousDue,

      totalReceivable,

      totalReceived,

      currentDue,

      paymentStatus,

      // ==========================================
      // ✅ Create time received payment history
      // ==========================================
      totalReceivedHistory,

      remarks: "",
    });

    return history;
  } catch (err) {
    console.error(
      "Create Rent History Error:",
      err
    );

    throw err;
  }
};

exports.updateClientRentHistory = async (req, res) => {
  try {
    const { id } = req.params;

    const {
      ebAmt = 0,
      flatEB = 0,
      adjEB = 0,
      adjAmt = 0,
      processingFees = 0,
      parkingCharges = 0,
      depositAmount = 0,
      totalReceived = 0,
      monthlyRent = 0,
      paymentComments,
      updatedByName,
      remarks = "",
    } = req.body;

    const history = await ClientRentHistory.findById(id);

    const user = req.body.updatedByName || req.body.createdByName || "System";
    let workLogs = history.workLogs || [];

    if (!history) {
      return res.status(404).json({
        success: false,
        message: "Rent history not found",
      });
    }

    // Latest Client Data
    const client = await Client.findById(history.clientId)
      .select("clientDoj noticeLastDate bookingType")
      .lean();

    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }
    const daysCount = history.daysCount;
    const receivedAmount = Number(totalReceived || 0);
    const oldRentHistoryData = history.toObject();
    const cumulativeReceived =
      (history.totalReceived || 0) + receivedAmount;

    const cumulativeAdjAmt =
      Number(history.adjAmt || 0) + Number(adjAmt || 0);


    const actualLastDay = new Date(
      history.year,
      history.month,
      0
    ).getDate();

    const rentDivider =
      actualLastDay === 31 ? 30 : actualLastDay;
    const calculation = calculateRentHistory({
      // monthlyRent: history.monthlyRent,
      // depositAmount: history.depositAmount,
      monthlyRent: Number(monthlyRent),
      depositAmount: Number(depositAmount),
      daysCount,
      previousDue: history.previousDue,
      ebAmt: Number(ebAmt),
      flatEB: Number(flatEB),
      adjEB: Number(adjEB),
      adjAmt: cumulativeAdjAmt,
      processingFees: history.processingFees,
      processingFees: Number(processingFees),
      parkingCharges: Number(parkingCharges),
      depositAmount: Number(depositAmount),
      rentReceived: cumulativeReceived,
      rentDivider,
      bookingType: client.bookingType,
    });
    Object.assign(history, calculation);
    if (!isNaN(receivedAmount) && receivedAmount !== 0) {
      history.totalReceivedHistory.push({
        amount: receivedAmount,
        date: new Date(),
      });
    }
    if (!isNaN(adjAmt) && adjAmt !== 0) {
      history.adjustedAmountHistory.push({
        amount: adjAmt,
        date: new Date(),
      });
    }
    const newRentHistoryData = {
      ...history.toObject(),
    };
    history.daysCount = daysCount;
    // Snapshot bhi update kar do
    history.clientDoj = client.clientDoj;
    history.noticeLastDate = client.noticeLastDate;

    history.remarks = remarks;
    // Payment Comment append
    if (!Array.isArray(history.paymentComments)) {
      history.paymentComments = [];
    }

    if (paymentComments?.trim()) {
      history.paymentComments.push({
        comment: `${updatedByName} : ${paymentComments.trim()}`,
        date: new Date(),
      });
    }
    // ============================================================
    // AUTOMATIC WORKLOG FOR EVERY CHANGED FIELD
    // ============================================================

    const automaticWorkLogs = generateWorkLogs({
      oldData: oldRentHistoryData,
      newData: newRentHistoryData,
      createdBy: user,

      ignoredFields: [
        "workLogs",
        // Payment/adjustment history is generated automatically
        "totalReceivedHistory",
        "adjustedAmountHistory",
        "paymentComments",
        // Mongo/system fields
        "_id",
        "__v",
        "createdAt",
        "updatedAt",

        // These are generated/updated automatically
        "generatedAt",
      ],
    });

    workLogs.push(...automaticWorkLogs);

    const newWorkLog = String(req.body.newWorkLog || "").trim();

    if (newWorkLog) {
      workLogs.push(
        createWorkLog({
          message: newWorkLog,
          createdBy: user,
        }),
      );
    }

    history.workLogs = workLogs;

    await history.save();
    // await history.save();

    const futureHistories = await ClientRentHistory.find({
      clientId: history.clientId,
      $or: [
        { year: { $gt: history.year } },
        {
          year: history.year,
          month: { $gt: history.month },
        },
      ],
    }).sort({
      year: 1,
      month: 1,
      createdAt: 1,
    });

    let latestHistory = history;
    let previousDue = Number(history.currentDue || 0);

    for (const futureHistory of futureHistories) {
      const actualLastDay = new Date(
        futureHistory.year,
        futureHistory.month,
        0
      ).getDate();

      const rentDivider =
        actualLastDay === 31 ? 30 : actualLastDay;

      const futureCalculation = calculateRentHistory({
        monthlyRent: Number(futureHistory.monthlyRent || 0),
        depositAmount: Number(futureHistory.depositAmount || 0),

        daysCount: Number(futureHistory.daysCount || 0),

        previousDue,

        ebAmt: Number(futureHistory.ebAmt || 0),
        flatEB: Number(futureHistory.flatEB || 0),
        adjEB: Number(futureHistory.adjEB || 0),
        adjAmt: Number(futureHistory.adjAmt || 0),

        processingFees: Number(
          futureHistory.processingFees || 0
        ),

        parkingCharges: Number(
          futureHistory.parkingCharges || 0
        ),

        processingFeesReceived: Number(
          futureHistory.processingFeesReceived || 0
        ),

        depositAmountReceived: Number(
          futureHistory.depositAmountReceived || 0
        ),

        rentReceived: Number(
          futureHistory.totalReceived || 0
        ),

        rentDivider,
        bookingType: client.bookingType,
      });

      Object.assign(futureHistory, futureCalculation);

      futureHistory.previousDue = previousDue;

      await futureHistory.save();
      // Ye latest history ko track karega
      latestHistory = futureHistory;
      previousDue = Number(
        futureHistory.currentDue || 0
      );
    }
    // ⭐ FINAL LATEST RENT SNAPSHOT
    await updateClientLatestRent(latestHistory);
    return res.status(200).json({
      success: true,
      message: "Rent history updated successfully",
      data: history,
    });
  } catch (error) {
    console.error("Update Rent History Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.deleteClientRentHistory = async (req, res) => {
  try {
    const { id } = req.params;

    const history = await ClientRentHistory.findById(id);

    if (!history) {
      return res.status(404).json({
        success: false,
        message: "Rent history not found",
      });
    }

    const client = await Client.findById(history.clientId)
      .select("clientDoj noticeLastDate bookingType")
      .lean();

    if (!client) {
      return res.status(404).json({
        success: false,
        message: "Client not found",
      });
    }

    const deletedYear = history.year;
    const deletedMonth = history.month;

    const clientId = history.clientId;

    // Delete selected month
    await ClientRentHistory.findByIdAndDelete(id);

    // Find the previous rent history before deleted month
    const previousHistory = await ClientRentHistory.findOne({
      clientId,
      $or: [
        { year: { $lt: deletedYear } },
        {
          year: deletedYear,
          month: { $lt: deletedMonth },
        },
      ],
    }).sort({
      year: -1,
      month: -1,
      createdAt: -1,
    });

    let previousDue = Number(previousHistory?.currentDue || 0);

    // Get all future rent histories
    const futureHistories = await ClientRentHistory.find({
      clientId,
      $or: [
        { year: { $gt: deletedYear } },
        {
          year: deletedYear,
          month: { $gt: deletedMonth },
        },
      ],
    }).sort({
      year: 1,
      month: 1,
      createdAt: 1,
    });

    let latestHistory = previousHistory || null;

    // Recalculate all future months
    for (const futureHistory of futureHistories) {
      const actualLastDay = new Date(
        futureHistory.year,
        futureHistory.month,
        0,
      ).getDate();

      const rentDivider = actualLastDay === 31 ? 30 : actualLastDay;

      const futureCalculation = calculateRentHistory({
        monthlyRent: Number(futureHistory.monthlyRent || 0),

        depositAmount: Number(futureHistory.depositAmount || 0),

        daysCount: Number(futureHistory.daysCount || 0),

        previousDue,

        ebAmt: Number(futureHistory.ebAmt || 0),

        flatEB: Number(futureHistory.flatEB || 0),

        adjEB: Number(futureHistory.adjEB || 0),

        adjAmt: Number(futureHistory.adjAmt || 0),

        processingFees: Number(futureHistory.processingFees || 0),

        parkingCharges: Number(futureHistory.parkingCharges || 0),

        processingFeesReceived: Number(
          futureHistory.processingFeesReceived || 0,
        ),

        depositAmountReceived: Number(futureHistory.depositAmountReceived || 0),

        rentReceived: Number(futureHistory.totalReceived || 0),

        rentDivider,

        bookingType: client.bookingType,
      });

      Object.assign(futureHistory, futureCalculation);

      futureHistory.previousDue = previousDue;

      await futureHistory.save();

      latestHistory = futureHistory;

      previousDue = Number(futureHistory.currentDue || 0);
    }

    // If there are no future histories,
    // previous history becomes the latest history.
    if (!latestHistory) {
      latestHistory = await ClientRentHistory.findOne({
        clientId,
      }).sort({
        year: -1,
        month: -1,
        createdAt: -1,
      });
    }

    // Update latest rent snapshot
    if (latestHistory) {
      await updateClientLatestRent(latestHistory);
    } else {
      // If this was the client's only rent history,
      // clear the latest rent snapshot if your helper supports it.
      await updateClientLatestRent(null);
    }

    return res.status(200).json({
      success: true,
      message: "Rent history deleted successfully",
    });
  } catch (error) {
    console.error("Delete Rent History Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


exports.exportClientRentData = async (req, res) => {
  try {
    const {
      search = "",
      filters = {},
      clientId = "",
      propertyId = "",
      rentIds = [],
      columns = [],
      clientName = "",
    } = req.body;
    // Build query using the selected filters
    const query = {};

    const selectedClientId = clientId || filters?.clientId;

    if (selectedClientId) {
      query.clientId = selectedClientId;
    }

    const selectedPropertyId = propertyId || filters?.propertyId;

    if (selectedPropertyId) {
      query.propertyId = selectedPropertyId;
    }

    // Apply search conditions
    if (search.trim()) {
      const regex = {
        $regex: search.trim(),
        $options: "i",
      };

      query.$or = [
        { propertyCode: regex },
        { paymentStatus: regex },
        { monthName: regex },
        { remarks: regex },
        {
          paymentComments: {
            $elemMatch: { comment: regex.$regex },
          },
        },
      ];
    }

    // Export selected records when IDs are provided
    if (Array.isArray(rentIds) && rentIds.length > 0) {
      const mongoose = require("mongoose");

      const validIds = rentIds.filter((id) =>
        mongoose.Types.ObjectId.isValid(id),
      );

      if (validIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: "No valid rent records selected.",
        });
      }

      query._id = { $in: validIds };
    }

    // Allowed export columns
    const defaultColumns = [
      "propertyCode",
      "paymentStatus",
      "monthName",
      "year",
      "currentDue",
      "totalReceived",
      "totalReceivable",
      "rentAmt",
      "daysCount",
      "ebAmt",
      "adjEB",
      "previousDue",
      "parkingCharges",
      "depositAmount",
      "processingFees",
      "adjAmt",
      "flatEB",
      "monthlyRent",
      "startDate",
      "endDate",
      "remarks",
    ];

    const exportColumns =
      Array.isArray(columns) && columns.length
        ? columns.filter((column) => defaultColumns.includes(column))
        : defaultColumns;

    const headerMap = {
      propertyCode: "Property Code",
      paymentStatus: "Pay Status",
      monthName: "Month",
      year: "Year",
      currentDue: "Current Due",
      totalReceived: "Total Received",
      totalReceivable: "Total Receivable",
      rentAmt: "Rent Amount",
      daysCount: "Days Count",
      ebAmt: "EB Amount",
      adjEB: "Adjusted EB",
      previousDue: "Previous Due",
      parkingCharges: "Parking Charges",
      depositAmount: "Deposit",
      processingFees: "Processing Fee",
      adjAmt: "Adjusted Amount",
      flatEB: "Flat EB",
      monthlyRent: "Monthly Rent",
      startDate: "Rent Start Date",
      endDate: "Rent Last Date",
      remarks: "Remarks",
    };

    // Query all matching records, not just the current frontend page
    const records = await ClientRentHistory.find(query)
      .select(`${exportColumns.join(" ")} propertyId`)
      .populate({
        path: "propertyId",
        select: "propertyCode",
      })
      .sort({ year: -1, month: -1, createdAt: -1 })
      .lean();

    // Set PDF download headers
    const filename = `rent-ledger-${new Date().toISOString().slice(0, 10)}.pdf`;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    // Landscape layout accommodates the many rent ledger columns
    const doc = new PDFDocument({
      size: "A3",
      layout: "landscape",
      margins: {
        top: 35,
        bottom: 35,
        left: 25,
        right: 25,
      },
      bufferPages: false,
    });

    doc.pipe(res);

    const pageWidth =
      doc.page.width - doc.page.margins.left - doc.page.margins.right;

    const columnWidth = pageWidth / exportColumns.length;
    const rowHeight = 32;

    // Render report title and table headings
    const drawHeader = () => {
      const reportTitle = clientName.trim()
        ? `Rent Ledger Report - (${clientName.trim()})`
        : "Rent Ledger Report";

      doc.font("Helvetica-Bold").fontSize(16).text(reportTitle, {
        align: "center",
      });

      doc.moveDown(0.5);

      doc
        .font("Helvetica")
        .fontSize(8)
        .text(`Generated: ${new Date().toLocaleDateString("en-IN")}`);

      doc.moveDown();

      const startX = doc.page.margins.left;
      const startY = doc.y;

      doc.save();
      doc.rect(startX, startY, pageWidth, rowHeight).fill("#e5e7eb");
      doc.restore();

      doc.font("Helvetica-Bold").fontSize(6.5);

      exportColumns.forEach((column, index) => {
        doc.text(
          headerMap[column] || column,
          startX + index * columnWidth + 2,
          startY + 5,
          {
            width: columnWidth - 4,
            height: rowHeight - 8,
            ellipsis: true,
          },
        );
      });

      doc.y = startY + rowHeight;
    };

    drawHeader();

    let rowIndex = 0;

    // Format values before writing each cell
    const formatValue = (column, value) => {
      if (value === null || value === undefined) {
        return "-";
      }

      if (["startDate", "endDate"].includes(column)) {
        const date = new Date(value);

        return Number.isNaN(date.getTime())
          ? "-"
          : date.toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            timeZone: "Asia/Kolkata",
          });
      }

      if (typeof value === "number") {
        return value.toLocaleString("en-IN");
      }

      if (typeof value === "object") {
        return JSON.stringify(value);
      }

      return String(value);
    };

    for (const record of records) {
      // Start a new page when the current page has insufficient space
      if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom) {
        doc.addPage();
        drawHeader();
      }

      const startX = doc.page.margins.left;
      const startY = doc.y;

      // Alternate row backgrounds for readability
      if (rowIndex % 2 === 0) {
        doc.save();
        doc.rect(startX, startY, pageWidth, rowHeight).fill("#f9fafb");
        doc.restore();
      }

      doc.font("Helvetica").fontSize(6.5).fillColor("#111827");

      exportColumns.forEach((column, index) => {
        const rawValue =
          column === "propertyCode"
            ? record.propertyId?.propertyCode
            : record[column];

        const value = formatValue(column, rawValue);

        doc.text(value, startX + index * columnWidth + 2, startY + 5, {
          width: columnWidth - 4,
          height: rowHeight - 8,
          ellipsis: true,
        });
      });

      doc
        .moveTo(startX, startY + rowHeight)
        .lineTo(startX + pageWidth, startY + rowHeight)
        .lineWidth(0.3)
        .strokeColor("#d1d5db")
        .stroke();

      doc.y = startY + rowHeight;
      rowIndex++;
    }

    // Show a message when no matching records exist
    if (rowIndex === 0) {
      doc.font("Helvetica").fontSize(12).text("No rent records found.", {
        align: "center",
      });
    }

    doc.end();
  } catch (error) {
    console.error("Export Client Rent Data Error:", error);

    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Failed to export rent ledger PDF.",
      });
    }

    res.end();
  }
};