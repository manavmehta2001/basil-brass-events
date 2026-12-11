// Runs every sample plus edge cases through the engine. Run: npm test
// Uses keyword rules only (no network), so results are deterministic.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { processRoster, type RunResult } from "../lib/run.ts";
import { keywordInterpret, normaliseDietary } from "../lib/interpret.ts";
import type { GuestOutcome } from "../lib/engine.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const samples = path.join(here, "..", "public", "samples");
const NOW = new Date("2026-01-01T09:00:00Z");

let passed = 0;
const failures: string[] = [];

async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  FAIL ${name}\n       ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function sample(name: string): Promise<RunResult> {
  const data = await readFile(path.join(samples, name));
  return processRoster({ kind: "xlsx", data: new Uint8Array(data) }, { useAI: false, startedAt: NOW });
}

function json(body: unknown, opts: { replies?: unknown } = {}): Promise<RunResult> {
  return processRoster({ kind: "json", body }, { useAI: false, startedAt: NOW, replies: opts.replies });
}

function ok(r: RunResult) {
  assert.equal(r.ok, true, `expected ok, got ${r.ok ? "" : r.error + ": " + r.message}`);
  if (!r.ok) throw new Error("unreachable");
  return r;
}

function invalid(r: RunResult, code: string) {
  assert.equal(r.ok, false, "expected the roster to be rejected");
  if (r.ok) throw new Error("unreachable");
  assert.ok(
    r.errors.some((e) => e.code === code),
    `expected error ${code}, got ${r.errors.map((e) => e.code).join(", ")}`,
  );
  assert.equal(r.guests_emailed, 0, "invalid roster must email no guests");
  return r;
}

const guestEmails = (r: { emails: { type: string; to: string }[] }) =>
  r.emails.filter((e) => e.type !== "final_headcount" && e.type !== "host_notice" && e.type !== "escalation");

const status = (r: { guests: GuestOutcome[] }, id: string): GuestOutcome => {
  const g = r.guests.find((x) => x.guest_id === id);
  assert.ok(g, `no guest ${id}`);
  return g;
};

async function main() {
  console.log("Samples");

  await check("official template: silent VIP escalated, headcount 0, final email format", async () => {
    const r = ok(await sample("official-template.xlsx"));
    assert.equal(status(r, "G001").status, "NO_REPLY");
    assert.equal(r.escalations.length, 1);
    assert.equal(r.escalations[0].subject, "[EV-01] ESCALATION [G001]");
    assert.equal(r.final_headcount.subject, "[EV-01] Final headcount");
    assert.match(r.final_headcount_text, /^G001 \| NO_REPLY \| 0$/m);
    assert.match(r.final_headcount_text, /^Total headcount \(including plus-ones\): 0$/m);
    assert.match(r.final_headcount_text, /Dietary requirements:\nNone$/);
    assert.equal(r.summary.emails_sent, 5, "1 invite + 2 reminders + 1 escalation + 1 final");
  });

  await check("full scenario: statuses, seats, waitlist, escalation", async () => {
    const r = ok(await sample("full-scenario.xlsx"));
    const expect: Record<string, [string, number]> = {
      G001: ["NO_REPLY", 0],
      G002: ["ATTENDING", 2],
      G003: ["DECLINED", 0],
      G004: ["DECLINED", 0],
      G005: ["ATTENDING", 3],
      G006: ["DECLINED", 0],
      G007: ["WAITLISTED", 0],
      G008: ["ATTENDING", 1],
      G009: ["ATTENDING", 1],
      G010: ["NO_REPLY", 0],
    };
    for (const [id, [st, seats]] of Object.entries(expect)) {
      assert.equal(status(r, id).status, st, `${id} status`);
      assert.equal(status(r, id).seats, seats, `${id} seats`);
    }
    assert.equal(r.summary.total_headcount, 7);
    assert.equal(r.summary.seats_left, 1);
    assert.deepEqual(r.final_headcount.dietary, { "Gluten-free": 1, Jain: 1, Vegetarian: 2 });
    assert.equal(r.escalations.length, 1);
    assert.equal(r.escalations[0].subject, "[EV-02] ESCALATION [G001]");
  });

  await check("full scenario: 'maybe' gets one clarification; opt-out and decliners get no later mail", async () => {
    const r = ok(await sample("full-scenario.xlsx"));
    const clar = r.emails.filter((e) => e.type === "clarification" && e.guest_id === "G004");
    assert.equal(clar.length, 1, "exactly one clarification to G004");
    assert.equal(status(r, "G004").flags.clarification_sent, true);
    const late = r.emails.filter((e) => e.guest_id === "G003" && e.minute > 20);
    assert.equal(late.length, 0, "G003 declined at minute 20 must not be emailed again");
    assert.equal(r.emails.filter((e) => e.guest_id === "G006" && e.minute > 30).length, 0, "G006 opted out");
    assert.equal(r.emails.filter((e) => e.type === "confirmation" && e.guest_id === "G006").length, 0);
  });

  await check("full scenario: waitlisted party gets a waitlist email, seated get confirmations", async () => {
    const r = ok(await sample("full-scenario.xlsx"));
    assert.equal(r.emails.filter((e) => e.type === "waitlist" && e.guest_id === "G007").length, 1);
    assert.equal(r.emails.filter((e) => e.type === "confirmation" && e.guest_id === "G002").length, 1);
    assert.equal(r.emails.filter((e) => e.type === "confirmation" && e.guest_id === "G007").length, 0);
  });

  await check("full scenario: reminders max 2 per guest, none after window closes", async () => {
    const r = ok(await sample("full-scenario.xlsx"));
    for (const g of r.guests) {
      assert.ok(g.flags.reminders_sent <= 2, `${g.guest_id} got ${g.flags.reminders_sent} reminders`);
    }
    assert.equal(status(r, "G010").flags.reminders_sent, 2);
    assert.ok(r.emails.every((e) => e.type !== "reminder" || e.minute < 60));
  });

  await check("full scenario: replies are sent as an override replies field", async () => {
    const data = await readFile(path.join(samples, "full-scenario.xlsx"));
    const r = ok(
      await processRoster(
        { kind: "xlsx", data: new Uint8Array(data) },
        { useAI: false, startedAt: NOW, replies: [{ guest_id: "G010", minute: 5, text: "yes, just me" }] },
      ),
    );
    assert.equal(status(r, "G010").status, "ATTENDING");
    assert.equal(status(r, "G002").status, "NO_REPLY", "sheet replies are replaced, not merged");
  });

  console.log("Invalid and garbage files");

  for (const [file, code] of [
    ["invalid-missing-event-sheet.xlsx", "MISSING_EVENT_SHEET"],
    ["invalid-empty-guest-list.xlsx", "EMPTY_GUEST_LIST"],
    ["invalid-guest-no-email.xlsx", "MISSING_GUEST_EMAIL"],
    ["invalid-no-host-email.xlsx", "MISSING_HOST_EMAIL"],
  ] as const) {
    await check(`${file} -> ${code}, nothing sent to guests`, async () => {
      const r = invalid(await sample(file), code);
      assert.equal(r.error, "INVALID_ROSTER");
      assert.ok(r.emails.every((e) => e.type === "host_notice"), "only a host notice may be emitted");
      assert.ok(r.emails.every((e) => e.subject.startsWith("[")), "subjects start with the event id");
    });
  }

  await check("invalid file with host email gives host notification with the right subject", async () => {
    const r = invalid(await sample("invalid-guest-no-email.xlsx"), "MISSING_GUEST_EMAIL");
    assert.ok(r.host_notification);
    assert.equal(r.host_notification?.subject, "[EV-01] Guest list problem - nothing sent to guests");
    assert.equal(r.host_notification?.to, "host@example.com");
  });

  await check("no host email -> no host notification", async () => {
    const r = invalid(await sample("invalid-no-host-email.xlsx"), "MISSING_HOST_EMAIL");
    assert.equal(r.host_notification, null);
  });

  await check("garbage bytes -> UNREADABLE_FILE, no crash", async () => {
    const r = await processRoster(
      { kind: "xlsx", data: new TextEncoder().encode("this is not a spreadsheet") },
      { useAI: false },
    );
    invalid(r, "UNREADABLE_FILE");
  });

  await check("empty bytes -> UNREADABLE_FILE, no crash", async () => {
    invalid(await processRoster({ kind: "xlsx", data: new Uint8Array(0) }, { useAI: false }), "UNREADABLE_FILE");
  });

  await check("every sample file in public/samples runs without throwing", async () => {
    const files = (await readdir(samples)).filter((f) => f.endsWith(".xlsx"));
    assert.ok(files.length >= 6, "expected all sample workbooks");
    for (const f of files) await sample(f);
  });

  console.log("Edge cases (JSON input)");

  const baseEvent = {
    event_id: "EV-09",
    event_name: "Test Dinner",
    venue_capacity: 2,
    host_email: "host@example.com",
    reminder_gap_minutes: 10,
    rsvp_window_minutes: 40,
  };
  const g = (id: string, vip: string, name = id) => ({ guest_id: id, name, email: `${id.toLowerCase()}@example.com`, vip });

  await check("VIP gets seats before earlier repliers", async () => {
    const r = ok(
      await json({
        guests: [g("G1", "No"), g("G2", "Yes"), g("G3", "No")],
        event: baseEvent,
        replies: [
          { guest_id: "G1", minute: 1, text: "yes" },
          { guest_id: "G3", minute: 2, text: "yes" },
          { guest_id: "G2", minute: 10, text: "yes" },
        ],
      }),
    );
    assert.equal(status(r, "G2").status, "ATTENDING");
    assert.equal(status(r, "G1").status, "ATTENDING");
    assert.equal(status(r, "G3").status, "WAITLISTED");
    assert.equal(r.summary.total_headcount, 2);
  });

  await check("greedy waitlist: a smaller later party takes the leftover seat", async () => {
    const r = ok(
      await json({
        guests: [g("G1", "No"), g("G2", "No"), g("G3", "No")],
        event: { ...baseEvent, venue_capacity: 4 },
        replies: [
          { guest_id: "G1", minute: 1, text: "Yes, bringing my wife and son" },
          { guest_id: "G2", minute: 2, text: "yes, bringing my wife" },
          { guest_id: "G3", minute: 3, text: "yes, just me" },
        ],
      }),
    );
    assert.equal(status(r, "G1").seats, 3);
    assert.equal(status(r, "G2").status, "WAITLISTED");
    assert.equal(status(r, "G3").status, "ATTENDING");
    assert.equal(r.summary.total_headcount, 4);
  });

  await check("late reply after the window is recorded as ignored", async () => {
    const r = ok(
      await json({
        guests: [g("G1", "No")],
        event: { ...baseEvent, rsvp_window_minutes: 30 },
        replies: [{ guest_id: "G1", minute: 31, text: "yes" }],
      }),
    );
    assert.equal(status(r, "G1").status, "NO_REPLY");
    assert.equal(status(r, "G1").replies[0].ignored, true);
  });

  await check("declined guest is never emailed again", async () => {
    const r = ok(
      await json({
        guests: [g("G1", "No")],
        event: baseEvent,
        replies: [{ guest_id: "G1", minute: 5, text: "no, can't make it" }],
      }),
    );
    assert.equal(status(r, "G1").status, "DECLINED");
    assert.equal(r.emails.filter((e) => e.guest_id === "G1" && e.minute > 5).length, 0);
  });

  await check("reminder gap >= window: no reminders and a warning", async () => {
    const r = ok(
      await json({
        guests: [g("G1", "No")],
        event: { ...baseEvent, reminder_gap_minutes: 60, rsvp_window_minutes: 45 },
      }),
    );
    assert.equal(r.emails.filter((e) => e.type === "reminder").length, 0);
    assert.ok(r.warnings.some((w) => w.code === "NO_REMINDERS_POSSIBLE"));
  });

  await check("reminders stop at 2 even with many checkpoints", async () => {
    const r = ok(
      await json({
        guests: [g("G004", "Yes")],
        event: { ...baseEvent, reminder_gap_minutes: 5, rsvp_window_minutes: 100 },
      }),
    );
    assert.equal(status(r, "G004").flags.reminders_sent, 2);
    assert.equal(r.escalations[0].subject, "[EV-09] ESCALATION [G004]");
  });

  await check("unclear twice -> one clarification, then counted as not attending", async () => {
    const r = ok(
      await json({
        guests: [g("G1", "No")],
        event: baseEvent,
        replies: [
          { guest_id: "G1", minute: 5, text: "maybe" },
          { guest_id: "G1", minute: 10, text: "maybe again" },
        ],
      }),
    );
    assert.equal(r.emails.filter((e) => e.type === "clarification").length, 1);
    assert.equal(status(r, "G1").status, "DECLINED");
  });

  await check("opt-out stops all reminders", async () => {
    const r = ok(
      await json({
        guests: [g("G1", "No")],
        event: baseEvent,
        replies: [{ guest_id: "G1", minute: 3, text: "Please stop emailing me." }],
      }),
    );
    assert.equal(status(r, "G1").status, "DECLINED");
    assert.equal(r.emails.filter((e) => e.type === "reminder").length, 0);
  });

  await check("declined guest's plus-ones do not take seats", async () => {
    const r = ok(
      await json({
        guests: [g("G1", "No")],
        event: baseEvent,
        replies: [{ guest_id: "G1", minute: 2, text: "no, bringing 3 friends" }],
      }),
    );
    assert.equal(status(r, "G1").plus_ones, 0);
    assert.equal(r.summary.total_headcount, 0);
  });

  await check("missing event sheet in JSON -> MISSING_EVENT_SHEET", async () => {
    invalid(await json({ guests: [g("G1", "No")] }), "MISSING_EVENT_SHEET");
  });

  await check("bad JSON-shaped body (not an object) fails cleanly", async () => {
    invalid(await json("nope"), "MISSING_GUESTS_SHEET");
  });

  await check("duplicate guest id and bad capacity are reported", async () => {
    const r = invalid(
      await json({
        guests: [g("G1", "No"), g("G1", "No")],
        event: { ...baseEvent, venue_capacity: 0 },
      }),
      "DUPLICATE_GUEST_ID",
    );
    assert.ok(r.errors.some((e) => e.code === "INVALID_CAPACITY"));
  });

  await check("'veggie' is vegetarian, 'egg' inside words is not, 'non-veg' is not a requirement", async () => {
    assert.equal(normaliseDietary("veggie"), "Vegetarian");
    assert.equal(normaliseDietary("Vegetarian"), "Vegetarian");
    assert.equal(normaliseDietary("non-veg"), null);
    assert.equal(normaliseDietary("Eggless"), "Eggless");
    assert.equal(normaliseDietary("gluten free"), "Gluten-free");
    assert.equal(normaliseDietary("peanut allergy"), "Nut allergy");
    assert.equal(normaliseDietary("vegetables"), null);
    assert.deepEqual(keywordInterpret("Yes, I'm non-veg and anything goes").dietary, []);
    assert.deepEqual(keywordInterpret("Yes, I'm veggie").dietary, ["Vegetarian"]);
  });

  await check("keyword reading of the spec examples", async () => {
    const a = keywordInterpret("yes, my wife and I are vegetarian");
    assert.equal(a.intent, "attending");
    assert.deepEqual(a.dietary, ["Vegetarian", "Vegetarian"]);

    const b = keywordInterpret("Yes, coming with my wife and our two kids, the kids are allergic to peanuts");
    assert.equal(b.plus_ones, 3);
    assert.deepEqual(b.dietary, ["Nut allergy", "Nut allergy"]);

    const c = keywordInterpret("Yes, bringing 2 colleagues, one is Jain");
    assert.equal(c.plus_ones, 2);
    assert.deepEqual(c.dietary, ["Jain"]);

    const d = keywordInterpret("Count me in. I'm bringing +1");
    assert.equal(d.plus_ones, 1);

    const e = keywordInterpret("Count me in! My wife and I are both vegetarian, so that is two veggie meals.");
    assert.equal(e.plus_ones, 1);
    assert.deepEqual(e.dietary, ["Vegetarian", "Vegetarian"]);

    const f = keywordInterpret("I am coming with two colleagues - one of them is Jain");
    assert.equal(f.plus_ones, 2);
    assert.deepEqual(f.dietary, ["Jain"]);
  });

  console.log("Optional real email");

  await check("real email is off by default and only goes to allowlisted addresses", async () => {
    const saved = { k: process.env.RESEND_API_KEY, a: process.env.MAIL_ALLOWLIST };
    try {
      delete process.env.RESEND_API_KEY;
      delete process.env.MAIL_ALLOWLIST;
      const mail = await import("../lib/mail.ts");
      assert.equal(mail.mailConfigured(), false);
      assert.equal(mail.recipientAllowed("anyone@example.com"), false);
      process.env.RESEND_API_KEY = "test-key";
      process.env.MAIL_ALLOWLIST = "Me@Example.com, other@example.com";
      assert.equal(mail.mailConfigured(), true);
      assert.equal(mail.recipientAllowed("me@example.com"), true);
      assert.equal(mail.recipientAllowed("guest@example.com"), false);
      assert.equal(mail.recipientAllowed("not an email"), false);
    } finally {
      if (saved.k === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = saved.k;
      if (saved.a === undefined) delete process.env.MAIL_ALLOWLIST;
      else process.env.MAIL_ALLOWLIST = saved.a;
    }
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    console.log("Failed: " + failures.join("; "));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
