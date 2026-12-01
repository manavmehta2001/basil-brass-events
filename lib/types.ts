// Shared types for the Basil & Brass RSVP / headcount engine.

export type Intent = "attending" | "declined" | "unclear" | "opt_out";

export interface Guest {
  guest_id: string;
  name: string;
  email: string;
  vip: boolean;
  row: number;
}

export interface EventInfo {
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
  row: number;
}

export interface Reply {
  guest_id: string;
  /** Minutes after the invitation was sent (minute 0 = upload). */
  minute: number;
  text: string;
  /** Row order in the source, used to break ties at the same minute. */
  order: number;
}

export interface Interpretation {
  intent: Intent;
  plus_ones: number;
  /** One entry per PERSON who has a dietary need. */
  dietary: string[];
  do_not_contact: boolean;
  reason: string;
}

export type EmailType =
  | "invite"
  | "reminder"
  | "clarification"
  | "confirmation"
  | "waitlist"
  | "escalation"
  | "final_headcount"
  | "host_notice";

export interface Email {
  minute: number;
  at: string;
  to: string;
  subject: string;
  body: string;
  type: EmailType;
  guest_id?: string;
}

export interface RosterIssue {
  code: string;
  message: string;
  sheet?: string;
  row?: number;
}

export type GuestStatus = "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";
