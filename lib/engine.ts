import type { Email, EventInfo, Guest, GuestStatus, Intent, Interpretation, Reply } from "./types.ts";

// ---------------------------------------------------------------------------
// RSVP simulation on a virtual clock. Minute 0 = upload. Pure: no I/O.
// ---------------------------------------------------------------------------

export interface ReplyRecord {
  minute: number;
  at: string;
  text: string;
  intent: Intent;
  plus_ones: number;
  dietary: string[];
  reason: string;
  ignored: boolean;
  note: string;
}

export interface GuestOutcome {
  guest_id: string;
  name: string;
  email: string;
  vip: boolean;
  status: GuestStatus;
  seats: number;
  plus_ones: number;
  dietary: string[];
  note: string;
  flags: {
    reminders_sent: number;
    clarification_sent: boolean;
    awaiting_clarification: boolean;
    do_not_contact: boolean;
    escalated: boolean;
  };
  replies: ReplyRecord[];
}

export interface FinalHeadcount {
  subject: string;
  to: string;
  body: string;
  lines: { guest_id: string; status: GuestStatus; seats: number }[];
  total_headcount: number;
  dietary: Record<string, number>;
}

export interface SimulateResult {
  guests: GuestOutcome[];
  emails: Email[];
  escalations: Email[];
  final_headcount: FinalHeadcount;
  final_headcount_text: string;
  summary: {
    capacity: number;
    total_headcount: number;
    seats_left: number;
    attending: number;
    declined: number;
    waitlisted: number;
    no_reply: number;
    vip_escalations: number;
    emails_sent: number;
    guest_emails_sent: number;
  };
}

interface GuestState {
  guest: Guest;
  reminders: number;
  clarificationSent: boolean;
  awaiting: boolean;
  intent: Intent | null;
  responded: boolean;
  plus_ones: number;
  dietary: string[];
  firstAttending: { minute: number; order: number } | null;
  dnc: boolean;
  history: ReplyRecord[];
}

type Timeline =
  | { minute: number; kind: 0; order: number; index: number }
  | { minute: number; kind: 1; order: number; reminderNo: number };

export function simulate(input: {
  guests: Guest[];
  event: EventInfo;
  replies: Reply[];
  interpretations: Interpretation[];
  startedAt: Date;
}): SimulateResult {
  const { guests, event, replies, interpretations, startedAt } = input;
  const eid = event.event_id;
  const ename = event.event_name;
  const host = event.host_email;
  const window = event.rsvp_window_minutes;
  const gap = event.reminder_gap_minutes;
  const emails: Email[] = [];

  const at = (minute: number) => new Date(startedAt.getTime() + minute * 60_000).toISOString();
  const send = (
    minute: number,
    to: string,
    subject: string,
    body: string,
    type: Email["type"],
    guest_id?: string,
  ) => {
    emails.push({ minute, at: at(minute), to, subject, body, type, ...(guest_id ? { guest_id } : {}) });
  };

  const states = new Map<string, GuestState>();
  for (const g of guests) {
    states.set(g.guest_id, {
      guest: g,
      reminders: 0,
      clarificationSent: false,
      awaiting: false,
      intent: null,
      responded: false,
      plus_ones: 0,
      dietary: [],
      firstAttending: null,
      dnc: false,
      history: [],
    });
  }

  // t = 0: invite everyone.
  for (const g of guests) {
    send(
      0,
      g.email,
      `[${eid}] You're invited: ${ename} - please RSVP`,
      `Hello ${firstName(g)},\n\nYou're invited to ${ename}. Please reply to this email within ${window} minutes and tell us:\n1. Are you coming?\n2. Are you bringing anyone? If so, how many?\n3. Do you have any dietary requirements?\n\nThank you,\nBasil & Brass Events`,
      "invite",
      g.guest_id,
    );
  }

  // Timeline: replies by minute then row order; reminders at k*gap while k*gap < window.
  // At equal minutes, replies run before reminders.
  const items: Timeline[] = replies.map((r, index) => ({ minute: r.minute, kind: 0, order: r.order, index }));
  [1, 2].forEach((k) => {
    if (k * gap < window) items.push({ minute: k * gap, kind: 1, order: 0, reminderNo: k });
  });
  items.sort((a, b) => a.minute - b.minute || a.kind - b.kind || a.order - b.order);

  for (const item of items) {
    if (item.kind === 1) {
      for (const g of guests) {
        const st = states.get(g.guest_id)!;
        if (!st.responded && !st.dnc && st.reminders < 2) {
          st.reminders++;
          send(
            item.minute,
            g.email,
            `[${eid}] Reminder ${st.reminders} of 2: please RSVP to ${ename}`,
            `Hello ${firstName(g)},\n\nA friendly reminder: we still need your RSVP for ${ename}. Please reply with whether you are coming, how many are bringing you, and any dietary requirements.\n\nThank you,\nBasil & Brass Events`,
            "reminder",
            g.guest_id,
          );
        }
      }
      continue;
    }

    const r = replies[item.index];
    const I = interpretations[item.index];
    const st = states.get(r.guest_id);
    if (!st || !I) continue;
    const rec: ReplyRecord = {
      minute: r.minute,
      at: at(r.minute),
      text: r.text,
      intent: I.intent,
      plus_ones: I.plus_ones,
      dietary: I.dietary,
      reason: I.reason,
      ignored: false,
      note: "",
    };
    st.history.push(rec);

    if (r.minute > window) {
      rec.ignored = true;
      rec.note = `Arrived at minute ${r.minute}, after the ${window}-minute window closed. Ignored.`;
      continue;
    }

    st.responded = true;
    st.awaiting = false;
    if (I.do_not_contact) st.dnc = true;

    switch (I.intent) {
      case "opt_out":
        st.intent = "opt_out";
        rec.note = "Asked not to be contacted. Counted as not attending.";
        break;
      case "declined":
        st.intent = "declined";
        rec.note = "Declined.";
        break;
      case "attending":
        st.intent = "attending";
        st.plus_ones = I.plus_ones;
        st.dietary = I.dietary;
        if (!st.firstAttending) st.firstAttending = { minute: r.minute, order: r.order };
        rec.note = `Attending, party of ${1 + I.plus_ones}.`;
        break;
      case "unclear":
        if (st.intent === "declined" || st.intent === "opt_out") {
          rec.ignored = true;
          rec.note = "Already declined or opted out, so this unclear reply is ignored.";
        } else if (!st.clarificationSent && !st.dnc) {
          st.clarificationSent = true;
          st.awaiting = true;
          if (st.intent !== "attending") st.intent = "unclear";
          rec.note = "Unclear. One clarification email sent.";
          send(
            r.minute,
            st.guest.email,
            `[${eid}] Quick check: are you coming to ${ename}?`,
            `Hello ${firstName(st.guest)},\n\nWe could not tell whether you are coming to ${ename}. Please reply with a clear yes or no, and tell us how many are bringing you.\n\nThank you,\nBasil & Brass Events`,
            "clarification",
            st.guest.guest_id,
          );
        } else {
          if (st.intent !== "attending") st.intent = "unclear";
          rec.note = st.dnc
            ? "Unclear, and the guest asked not to be contacted, so no clarification was sent."
            : "Still unclear after the clarification. Counted as not attending.";
        }
        break;
    }
  }

  // ---- Window closes (minute = window) ------------------------------------
  const pool = guests
    .filter((g) => states.get(g.guest_id)!.intent === "attending")
    .sort((a, b) => {
      const sa = states.get(a.guest_id)!;
      const sb = states.get(b.guest_id)!;
      const va = Number(b.vip) - Number(a.vip);
      if (va !== 0) return va;
      const fa = sa.firstAttending ?? { minute: 0, order: 0 };
      const fb = sb.firstAttending ?? { minute: 0, order: 0 };
      return fa.minute - fb.minute || fa.order - fb.order;
    });

  let remaining = event.venue_capacity;
  const seated = new Set<string>();
  const waitNote = new Map<string, string>();
  for (const g of pool) {
    const st = states.get(g.guest_id)!;
    const party = 1 + st.plus_ones;
    if (party <= remaining) {
      seated.add(g.guest_id);
      remaining -= party;
    } else {
      waitNote.set(
        g.guest_id,
        `Waitlisted: the party of ${party} did not fit. ${remaining} seat(s) were left when it was checked.`,
      );
    }
  }

  const outcomes: GuestOutcome[] = [];
  const escalations: Email[] = [];
  for (const g of guests) {
    const st = states.get(g.guest_id)!;
    let status: GuestStatus;
    let seats = 0;
    let note: string;
    if (seated.has(g.guest_id)) {
      status = "ATTENDING";
      seats = 1 + st.plus_ones;
      note = seats > 1 ? `Seated: party of ${seats} (guest + ${st.plus_ones}).` : "Seated.";
    } else if (waitNote.has(g.guest_id)) {
      status = "WAITLISTED";
      note = waitNote.get(g.guest_id)!;
    } else if (!st.responded) {
      status = "NO_REPLY";
      note = g.vip
        ? "VIP with no reply by the deadline. Escalated to the host and not counted."
        : "No reply by the deadline. Not counted.";
    } else {
      status = "DECLINED";
      if (st.intent === "declined") note = "Declined. Counted as not attending.";
      else if (st.intent === "opt_out") note = "Asked not to be contacted. Counted as not attending.";
      else if (st.awaiting) note = "No answer to the clarification email. Counted as not attending.";
      else if (st.dnc) note = "Unclear, and asked not to be contacted. Counted as not attending.";
      else note = "Still unclear after the clarification. Counted as not attending.";
    }

    if (status === "NO_REPLY" && g.vip) {
      const esc: Email = {
        minute: window,
        at: at(window),
        to: host,
        subject: `[${eid}] ESCALATION [${g.guest_id}]`,
        body: `VIP ${g.guest_id} (${g.name || "name not given"}, ${g.email}) has not replied by the RSVP deadline.\nThis guest is NOT counted in the headcount. Please contact them directly; the system will not contact the caterer.`,
        type: "escalation",
        guest_id: g.guest_id,
      };
      escalations.push(esc);
      emails.push(esc);
    }

    outcomes.push({
      guest_id: g.guest_id,
      name: g.name,
      email: g.email,
      vip: g.vip,
      status,
      seats,
      plus_ones: seated.has(g.guest_id) || waitNote.has(g.guest_id) ? st.plus_ones : 0,
      dietary: st.dietary,
      note,
      flags: {
        reminders_sent: st.reminders,
        clarification_sent: st.clarificationSent,
        awaiting_clarification: st.awaiting,
        do_not_contact: st.dnc,
        escalated: status === "NO_REPLY" && g.vip,
      },
      replies: st.history,
    });
  }

  // Confirmations to seated guests, then waitlist notices (never to do-not-contact guests).
  for (const o of outcomes) {
    if (o.status !== "ATTENDING" || o.flags.do_not_contact) continue;
    send(
      window,
      o.email,
      `[${eid}] You're confirmed: ${ename}`,
      `Hello ${firstName(o)},\n\nYou're confirmed for ${ename}: ${o.seats} seat(s) for you and your party.\n\nThank you,\nBasil & Brass Events`,
      "confirmation",
      o.guest_id,
    );
  }
  for (const o of outcomes) {
    if (o.status !== "WAITLISTED" || o.flags.do_not_contact) continue;
    send(
      window,
      o.email,
      `[${eid}] You're on the waitlist: ${ename}`,
      `Hello ${firstName(o)},\n\nThank you for replying. ${ename} is full, so you are on the waitlist for now. We will contact you if a seat frees up.\n\nBasil & Brass Events`,
      "waitlist",
      o.guest_id,
    );
  }

  // Final headcount to the host (one email).
  const total = outcomes.reduce((sum, o) => sum + o.seats, 0);
  const dietary: Record<string, number> = {};
  for (const o of outcomes) {
    if (o.status !== "ATTENDING") continue;
    for (const d of o.dietary) dietary[d] = (dietary[d] ?? 0) + 1;
  }
  const dietaryKeys = Object.keys(dietary).sort((a, b) => a.localeCompare(b));
  const sortedDiet: Record<string, number> = {};
  for (const k of dietaryKeys) sortedDiet[k] = dietary[k];

  const lines = outcomes.map((o) => ({ guest_id: o.guest_id, status: o.status, seats: o.seats }));
  const bodyLines = [
    ...lines.map((l) => `${l.guest_id} | ${l.status} | ${l.seats}`),
    `Total headcount (including plus-ones): ${total}`,
    "Dietary requirements:",
    ...(dietaryKeys.length ? dietaryKeys.map((k) => `${k}: ${sortedDiet[k]}`) : ["None"]),
  ];
  const finalBody = bodyLines.join("\n");
  const finalSubject = `[${eid}] Final headcount`;
  send(window, host, finalSubject, finalBody, "final_headcount");

  const count = (s: GuestStatus) => outcomes.filter((o) => o.status === s).length;
  const guestEmails = emails.filter((e) => e.type !== "escalation" && e.type !== "final_headcount" && e.type !== "host_notice").length;

  return {
    guests: outcomes,
    emails,
    escalations,
    final_headcount: {
      subject: finalSubject,
      to: host,
      body: finalBody,
      lines,
      total_headcount: total,
      dietary: sortedDiet,
    },
    final_headcount_text: finalBody,
    summary: {
      capacity: event.venue_capacity,
      total_headcount: total,
      seats_left: event.venue_capacity - total,
      attending: count("ATTENDING"),
      declined: count("DECLINED"),
      waitlisted: count("WAITLISTED"),
      no_reply: count("NO_REPLY"),
      vip_escalations: escalations.length,
      emails_sent: emails.length,
      guest_emails_sent: guestEmails,
    },
  };
}

function firstName(g: { name: string }): string {
  const n = (g.name || "").trim().split(/\s+/)[0];
  return n || "there";
}
