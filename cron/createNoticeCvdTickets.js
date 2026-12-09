const cron = require("node-cron");

const {
  createNoticeCvdTickets,
} = require("../controllers/ticketController");

// Every day at 01:00 AM
cron.schedule(
  "*/10 * * * * *",
  async () => {
    try {
      console.log("Notice/CVD Ticket Generation Started");

    //   const result = await createNoticeCvdTickets();

      console.log("Notice/CVD Ticket Generation Completed");
    } catch (err) {
      console.error(
        "Notice/CVD Ticket Cron Error:",
        err.message
      );
    }
  },
  {
    timezone: "Asia/Kolkata",
  }
);

console.log("Notice/CVD Ticket Cron Loaded");