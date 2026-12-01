import { interpretReplies, type ParserInfo } from "./interpret.ts";
import { simulate, type SimulateResult } from "./engine.ts";
import { checkRoster, isEmail, readWorkbook, sheetsFromJson, type RawSheet } from "./roster.ts";
import type { Email, EventInfo, RosterIssue } from "./types.ts";

// ---------------------------------------------------------------------------
// validate -> interpret -> simulate. The single entry point for the API.
// ---------------------------------------------------------------------------

export type RunSource = { kind: "xlsx"; data: Uint8Array } | { kind: "json"; body: unknown };

export interface RunOptions {
  /** Defaults to true unless DISABLE_AI=1. */
  useAI?: boolean;
  /** Virtual clock start. Defaults to now. */
  startedAt?: Date;
  /** Replaces the sheet's replies when given (a JSON array). */
  replies?: unknown;
}

export type RunResult =
  | ({
      ok: true;
      source: RunSource["kind"];
      event: EventInfo;
      sheets: { guests: string | null; event: string | null; replies: string | null };
      errors: RosterIssue[];
      warnings: RosterIssue[];
      parser: ParserInfo["parser"];
      model: string | null;
      parser_note: string | null;
      guests_emailed: number;
    } & SimulateResult)
  | {
      ok: false;
      error: "INVALID_ROSTER";
      message: string;
      source: RunSource["kind"];
      errors: RosterIssue[];
      warnings: RosterIssue[];
      host_notification: Email | null;
      emails: Email[];
      guests_emailed: 0;
      sheets: { guests: string | null; event: string | null; replies: string | null };
      event: EventInfo | null;
    };

export async function processRoster(source: RunSource, opts: RunOptions = {}): Promise<RunResult> {
  const useAI = opts.useAI ?? process.env.DISABLE_AI !== "1";
  const startedAt = opts.startedAt ?? new Date();

  let sheets: RawSheet[];
  let readError: string | undefined;
  let replyOverride: unknown = opts.replies;
  if (source.kind === "xlsx") {
    const read = await readWorkbook(source.data);
    sheets = read.sheets;
    readError = read.readError;
  } else {
    const body = (source.body && typeof source.body === "object" ? source.body : {}) as Record<string, unknown>;
    sheets = sheetsFromJson(body);
    if (replyOverride === undefined) replyOverride = body.replies;
  }

  const check = checkRoster(sheets, { replyOverride, readError });

  if (!check.ok) {
    const eid = check.event?.event_id || "NO-EVENT-ID";
    const host = check.event?.host_email ?? "";
    const hostOk = isEmail(host);
    const problems = check.errors.map((e) => `- ${e.message}`).join("\n");
    const hostNotification: Email | null = hostOk
      ? {
          minute: 0,
          at: startedAt.toISOString(),
          to: host,
          subject: `[${eid}] Guest list problem - nothing sent to guests`,
          body: `The guest list for ${check.event?.event_name || eid} could not be processed, so NO invitations or reminders were sent to guests.\n\nProblems found:\n${problems}\n\nPlease fix the spreadsheet and upload it again.`,
          type: "host_notice",
        }
      : null;
    const first = check.errors[0]?.message ?? "The file could not be processed.";
    return {
      ok: false,
      error: "INVALID_ROSTER",
      message: `The guest list has ${check.errors.length} problem(s). Nothing was sent to guests. ${first}`,
      source: source.kind,
      errors: check.errors,
      warnings: check.warnings,
      host_notification: hostNotification,
      emails: hostNotification ? [hostNotification] : [],
      guests_emailed: 0,
      sheets: check.sheets,
      event: check.event,
    };
  }

  const event = check.event!;
  const { interpretations, info } = await interpretReplies(check.replies, useAI);
  const sim = simulate({
    guests: check.guests,
    event,
    replies: check.replies,
    interpretations,
    startedAt,
  });

  return {
    ok: true,
    source: source.kind,
    event,
    sheets: check.sheets,
    errors: [],
    warnings: check.warnings,
    parser: info.parser,
    model: info.model,
    parser_note: info.parser_note,
    guests_emailed: sim.summary.guest_emails_sent,
    ...sim,
  };
}
