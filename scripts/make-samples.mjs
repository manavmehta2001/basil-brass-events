// Generates the sample workbooks in public/samples/. Run: npm run samples
import ExcelJS from "exceljs";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, "..", "public", "samples");

const GUEST_HEADERS = ["guest_id", "name", "email", "vip"];
const EVENT_HEADERS = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
];
const REPLY_HEADERS = ["guest_id", "minutes_after_start", "reply"];

function addSheet(wb, name, headers, rows) {
  const ws = wb.addWorksheet(name);
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  headers.forEach((h, i) => {
    ws.getColumn(i + 1).width = Math.max(12, h.length + 4);
  });
  return ws;
}

async function save(name, build) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Basil & Brass sample generator";
  build(wb);
  await wb.xlsx.writeFile(path.join(outDir, name));
  console.log("wrote", path.join("public", "samples", name));
}

const officialGuests = [["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"]];
const officialEvent = [["EV-01", "Annual Client Dinner", 60, "host@example.com", 15, 45]];

const fullGuests = [
  ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"],
  ["G002", "Rahul Mehta", "rahul.mehta@example.com", "No"],
  ["G003", "Asha Iyer", "asha.iyer@example.com", "No"],
  ["G004", "Vikram Rao", "vikram.rao@example.com", "Yes"],
  ["G005", "Priya Kulkarni", "priya.kulkarni@example.com", "No"],
  ["G006", "Arjun Desai", "arjun.desai@example.com", "No"],
  ["G007", "Sanjay Patil", "sanjay.patil@example.com", "No"],
  ["G008", "Meera Nair", "meera.nair@example.com", "Yes"],
  ["G009", "Karan Shah", "karan.shah@example.com", "No"],
  ["G010", "Divya Menon", "divya.menon@example.com", "No"],
];
const fullEvent = [["EV-02", "Partner Offsite Dinner", 8, "host@example.com", 15, 60]];
// Replies cover: attending with wife, both vegetarian; can't make it; "maybe" then
// "still not sure"; two colleagues with one Jain; "please stop emailing me";
// VIP attending gluten-free; husband and son (party of 3 that waitlists); "yes, just me".
// G001 (VIP) and G010 never reply.
const fullReplies = [
  ["G002", 10, "Yes, I'll be there! I'm bringing my wife. We are both vegetarian."],
  ["G005", 15, "Yes, bringing two colleagues with me. One of them is Jain."],
  ["G007", 20, "Yes, coming with my husband and son."],
  ["G003", 20, "Sorry, can't make it this time."],
  ["G004", 25, "Maybe, let me check."],
  ["G006", 30, "Please stop emailing me."],
  ["G008", 35, "Count me in. I'm gluten-free."],
  ["G009", 50, "yes, just me"],
  ["G004", 60, "Still not sure, sorry."],
];

await mkdir(outDir, { recursive: true });

await save("official-template.xlsx", (wb) => {
  addSheet(wb, "Guests", GUEST_HEADERS, officialGuests);
  addSheet(wb, "Event", EVENT_HEADERS, officialEvent);
});

await save("full-scenario.xlsx", (wb) => {
  addSheet(wb, "Guests", GUEST_HEADERS, fullGuests);
  addSheet(wb, "Event", EVENT_HEADERS, fullEvent);
  addSheet(wb, "Replies", REPLY_HEADERS, fullReplies);
});

await save("invalid-missing-event-sheet.xlsx", (wb) => {
  addSheet(wb, "Guests", GUEST_HEADERS, fullGuests);
});

await save("invalid-empty-guest-list.xlsx", (wb) => {
  addSheet(wb, "Guests", GUEST_HEADERS, []);
  addSheet(wb, "Event", EVENT_HEADERS, officialEvent);
});

await save("invalid-guest-no-email.xlsx", (wb) => {
  const guests = [
    ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"],
    ["G002", "Rahul Mehta", "", "No"],
  ];
  addSheet(wb, "Guests", GUEST_HEADERS, guests);
  addSheet(wb, "Event", EVENT_HEADERS, officialEvent);
});

await save("invalid-no-host-email.xlsx", (wb) => {
  addSheet(wb, "Guests", GUEST_HEADERS, officialGuests);
  addSheet(wb, "Event", EVENT_HEADERS, [["EV-01", "Annual Client Dinner", 60, "", 15, 45]]);
});
