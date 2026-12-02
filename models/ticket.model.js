const mongoose = require("mongoose");

const TicketSchema = new mongoose.Schema(
  {
    ticketId: {
      type: String,
      required: true,
      unique: true,
      index: true, // <-- Add this
    },

    propertyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Property",
      required: true,
      index: true, // <-- Add this
    },
    dateCreated: String,

    title: String,
    description: String,
    targetDate: String,
    bedNo: String,
    roomNo: String,
    // attachment: [String],
    attachment: [
      {
        url: String,
        role: String,
        uploadedBy: String,
        uploadedAt: String,
      }
    ],

    customerImpacted: String,
    escalated: String,

    category: String,
    status: String,
    priority: String,
    department: String,

    manager: String,
    ticketManager: String,
    assignee: String,

    createdBy: String,
    createdById: String,
    createdByName: String,

    closedDate: Date,

    updatedById: String,
    updatedByName: String,
    updatedDateTime: String,

    lateResolved: String,

    acknowledgedDate: String,
    lateAcknowledged: String,

    hindiTitle: String,
    hindiDescription: String,

    workLogs: [
      {
        message: String,
        createdBy: String,
        role: String,
        createdAt: {
          type: String,
          default: String,
        },
      },
    ],

    internalComments: String,

    estimatedTimeToResolve: String,
    actualTimeSpent: String,

    auditorLogs: [
      {
        message: String,
        createdBy: String,
        createdAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    teamCode: String,
    propertyLocation: String,
  },
  {
    timestamps: true,
  }
);

// Explicit indexes
// TicketSchema.index({ ticketId: 1 }, { unique: true });
TicketSchema.index({ createdAt: -1, _id: -1 });
TicketSchema.index({ propertyCode: 1 });
TicketSchema.index({ status: 1 });
TicketSchema.index({ priority: 1 });
TicketSchema.index({ department: 1 });

module.exports = mongoose.model("Ticket", TicketSchema);