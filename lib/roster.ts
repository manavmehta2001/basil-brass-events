import ExcelJS from "exceljs";
import type { EventInfo, Guest, Reply, RosterIssue } from "./types.ts";

// ---------------------------------------------------------------------------
// Raw sheet model: every sheet becomes headers + rows of normalised strings.
// The xlsx reader and the JSON input both produce this shape.
// ---------------------------------------------------------------------------

export interface RawRow {
  row: number;
  values: Record<string, string>;
}

export interface RawSheet {
  name: string;
  headers: string[];
  rows: RawRow[];
}

export interface RosterCheck {
  ok: boolean;
  errors: RosterIssue[];
  warnings: RosterIssue[];
  guests: Guest[];
  event: EventInfo | null;
  replies: Reply[];
  sheets: { guests: string | null; event: string | null; replies: string | null };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmail(s: string): boolean {
  return EMAIL_RE.test(s.trim());
}

export function normaliseHeader(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

/** Turn any exceljs cell value (rich text, hyperlink, formula, date...) into plain text. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (Array.isArray(o.richText)) {
      return (o.richText as { text?: unknown }[])
        .map((p) => (p && p.text !== undefined ? String(p.text) : ""))
        .join("")
        .trim();
    }
    if (typeof o.hyperlink === "string") {
      // Emails are often turned into hyperlinks: {text, hyperlink: "mailto:x@y"}.
      const link = o.hyperlink.replace(/^mailto:/i, "").trim();
      const text = o.text === undefined ? "" : cellText(o.text);
      return text.includes("@") || !link.includes("@") ? text : link;
    }
    if ("result" in o) return cellText(o.result); // formula result
    if ("text" in o) return cellText(o.text);
    if ("error" in o) return "";
  }
  return String(value).trim();
}

/** Read an .xlsx buffer into raw sheets. Never throws. */
export async function readWorkbook(
  data: Uint8Array,
): Promise<{ sheets: RawSheet[]; readError?: string }> {
  const wb = new ExcelJS.Workbook();
  try {
    const buf = Buffer.from(data) as unknown as Parameters<typeof wb.xlsx.load>[0];
    await wb.xlsx.load(buf);
  } catch {
    return {
      sheets: [],
      readError: "The file could not be read as an Excel (.xlsx) workbook. Save it as .xlsx and try again.",
    };
  }
  const sheets: RawSheet[] = [];
  wb.eachSheet((ws) => {
    const headerRow = ws.getRow(1);
    const cols: { index: number; key: string }[] = [];
    for (let c = 1; c <= ws.columnCount; c++) {
      const key = normaliseHeader(cellText(headerRow.getCell(c).value));
      if (key && !cols.some((x) => x.key === key)) cols.push({ index: c, key });
    }
    const rows: RawRow[] = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const values: Record<string, string> = {};
      let any = false;
      for (const col of cols) {
        const t = cellText(row.getCell(col.index).value);
        values[col.key] = t;
        if (t) any = true;
      }
      if (any) rows.push({ row: r, values });
    }
    sheets.push({ name: ws.name, headers: cols.map((c) => c.key), rows });
  });
  return { sheets };
}

/** Build raw sheets from a JSON body {guests, event}. */
export function sheetsFromJson(body: unknown): RawSheet[] {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const sheets: RawSheet[] = [];
  if (b.guests !== undefined) sheets.push(objectsToSheet("Guests", b.guests));
  if (b.event !== undefined) sheets.push(objectsToSheet("Event", b.event));
  return sheets;
}

function objectsToSheet(name: string, value: unknown): RawSheet {
  const list: unknown[] = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? [value]
      : [];
  const headers: string[] = [];
  const rows: RawRow[] = [];
  list.forEach((obj, i) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return;
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const key = normaliseHeader(k);
      if (!key) continue;
      if (!headers.includes(key)) headers.push(key);
      values[key] = cellText(v);
    }
    if (Object.values(values).some((x) => x !== "")) rows.push({ row: i + 1, values });
  });
  return { name, headers, rows };
}

function pickSheet(
  sheets: RawSheet[],
  used: Set<RawSheet>,
  names: string[],
  sniff: (headers: string[]) => boolean,
): RawSheet | null {
  const free = sheets.filter((s) => !used.has(s));
  const named = free.find((s) => names.includes(s.name.trim().toLowerCase()));
  const found = named ?? free.find((s) => sniff(s.headers)) ?? null;
  if (found) used.add(found);
  return found;
}

export function parseVip(raw: string): { value: boolean; known: boolean } {
  const t = raw.trim().toLowerCase();
  if (["yes", "y", "true", "1", "vip"].includes(t)) return { value: true, known: true };
  if (["no", "n", "false", "0", ""].includes(t)) return { value: false, known: true };
  return { value: false, known: false };
}

function toNumber(s: string): number {
  const t = s.trim();
  if (!t) return NaN;
  return Number(t);
}

function who(id: string, name: string, row: number): string {
  const idPart = id ? `Guest ${id}` : `Guest on row ${row}`;
  return name ? `${idPart} (${name}, row ${row})` : `${idPart} (row ${row})`;
}

/** Validate raw sheets. Pure: no I/O. */
export function checkRoster(
  sheets: RawSheet[],
  opts: { replyOverride?: unknown; readError?: string } = {},
): RosterCheck {
  const errors: RosterIssue[] = [];
  const warnings: RosterIssue[] = [];
  const used = new Set<RawSheet>();

  if (opts.readError) {
    errors.push({ code: "UNREADABLE_FILE", message: opts.readError });
    return {
      ok: false,
      errors,
      warnings,
      guests: [],
      event: null,
      replies: [],
      sheets: { guests: null, event: null, replies: null },
    };
  }

  const guestSheet = pickSheet(sheets, used, ["guests", "guest", "guest list", "guest_list"], (h) =>
    h.includes("guest_id") && h.includes("email"),
  );
  const eventSheet = pickSheet(sheets, used, ["event", "event details"], (h) =>
    ["event_id", "venue_capacity", "host_email"].some((x) => h.includes(x)),
  );
  const replySheet = pickSheet(sheets, used, ["replies", "reply", "rsvp replies"], (h) =>
    h.includes("guest_id") && (h.includes("reply") || h.includes("minutes_after_start")),
  );

  // ---- Guests ------------------------------------------------------------
  const guests: Guest[] = [];
  const seenIds = new Set<string>();
  const seenEmails = new Map<string, string>();
  if (!guestSheet) {
    errors.push({
      code: "MISSING_GUESTS_SHEET",
      message: 'The workbook has no "Guests" sheet (columns: guest_id, name, email, vip).',
    });
  } else if (guestSheet.rows.length === 0) {
    errors.push({
      code: "EMPTY_GUEST_LIST",
      sheet: guestSheet.name,
      message: `The "${guestSheet.name}" sheet has a header row but no guests underneath it.`,
    });
  } else {
    for (const { row, values } of guestSheet.rows) {
      const id = values.guest_id ?? "";
      const name = values.name ?? "";
      const email = values.email ?? "";
      const label = who(id, name, row);
      if (!id) {
        errors.push({ code: "MISSING_GUEST_ID", sheet: guestSheet.name, row, message: `${label} has no guest_id.` });
      } else if (seenIds.has(id)) {
        errors.push({ code: "DUPLICATE_GUEST_ID", sheet: guestSheet.name, row, message: `guest_id ${id} appears more than once (row ${row}).` });
      }
      if (!email) {
        errors.push({ code: "MISSING_GUEST_EMAIL", sheet: guestSheet.name, row, message: `${label} has no email address. Guests are reached by email only.` });
      } else if (!isEmail(email)) {
        errors.push({ code: "INVALID_GUEST_EMAIL", sheet: guestSheet.name, row, message: `${label} has an invalid email address "${email}".` });
      } else {
        const key = email.toLowerCase();
        const prior = seenEmails.get(key);
        if (prior) {
          warnings.push({ code: "DUPLICATE_GUEST_EMAIL", sheet: guestSheet.name, row, message: `${label} shares the email ${email} with guest ${prior}.` });
        } else {
          seenEmails.set(key, id || `row ${row}`);
        }
      }
      if (!name) {
        warnings.push({ code: "MISSING_GUEST_NAME", sheet: guestSheet.name, row, message: `${label} has no name; the email will say "Hello".` });
      }
      const vip = parseVip(values.vip ?? "");
      if (!vip.known) {
        warnings.push({ code: "UNCLEAR_VIP", sheet: guestSheet.name, row, message: `${label} has an unclear vip value "${values.vip}"; treated as not VIP.` });
      }
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        guests.push({ guest_id: id, name, email, vip: vip.value, row });
      }
    }
  }

  // ---- Event -------------------------------------------------------------
  let event: EventInfo | null = null;
  if (!eventSheet) {
    errors.push({ code: "MISSING_EVENT_SHEET", message: 'The workbook has no "Event" sheet (one row: event_id, event_name, venue_capacity, host_email, reminder_gap_minutes, rsvp_window_minutes).' });
  } else if (eventSheet.rows.length === 0) {
    errors.push({ code: "EMPTY_EVENT_SHEET", sheet: eventSheet.name, message: `The "${eventSheet.name}" sheet has no event row under the header.` });
  } else {
    if (eventSheet.rows.length > 1) {
      warnings.push({ code: "MULTIPLE_EVENT_ROWS", sheet: eventSheet.name, row: eventSheet.rows[1].row, message: `The Event sheet has ${eventSheet.rows.length} rows; only the first (row ${eventSheet.rows[0].row}) is used.` });
    }
    const { row, values: v } = eventSheet.rows[0];
    const eventId = v.event_id ?? "";
    const eventName = v.event_name ?? "";
    const host = v.host_email ?? "";
    const capacity = toNumber(v.venue_capacity ?? "");
    const gap = toNumber(v.reminder_gap_minutes ?? "");
    const window = toNumber(v.rsvp_window_minutes ?? "");
    const sh = eventSheet.name;

    if (!eventId) errors.push({ code: "MISSING_EVENT_ID", sheet: sh, row, message: `The Event row (row ${row}) has no event_id, e.g. EV-01.` });
    if (!eventName) warnings.push({ code: "MISSING_EVENT_NAME", sheet: sh, row, message: `The Event row (row ${row}) has no event_name; the event ID is used instead.` });
    if (!host) {
      errors.push({ code: "MISSING_HOST_EMAIL", sheet: sh, row, message: `The Event row (row ${row}) has no host_email. The host must receive the headcount.` });
    } else if (!isEmail(host)) {
      errors.push({ code: "INVALID_HOST_EMAIL", sheet: sh, row, message: `host_email "${host}" is not a valid email address.` });
    }
    if (!(Number.isInteger(capacity) && capacity > 0)) {
      errors.push({ code: "INVALID_CAPACITY", sheet: sh, row, message: `venue_capacity must be a whole number greater than 0 (found "${v.venue_capacity ?? ""}").` });
    }
    if (!(Number.isFinite(gap) && gap > 0)) {
      errors.push({ code: "INVALID_REMINDER_GAP", sheet: sh, row, message: `reminder_gap_minutes must be greater than 0 (found "${v.reminder_gap_minutes ?? ""}").` });
    }
    if (!(Number.isFinite(window) && window > 0)) {
      errors.push({ code: "INVALID_RSVP_WINDOW", sheet: sh, row, message: `rsvp_window_minutes must be greater than 0 (found "${v.rsvp_window_minutes ?? ""}").` });
    }
    if (Number.isFinite(gap) && Number.isFinite(window) && gap > 0 && window > 0 && gap >= window) {
      warnings.push({ code: "NO_REMINDERS_POSSIBLE", sheet: sh, row, message: `The reminder gap (${gap} min) is not shorter than the RSVP window (${window} min), so no reminders will be sent.` });
    }
    if (Number.isFinite(window) && window > 120) {
      warnings.push({ code: "WINDOW_OVER_TWO_HOURS", sheet: sh, row, message: `The RSVP window is ${window} minutes (over two hours).` });
    }
    event = {
      event_id: eventId,
      event_name: eventName || eventId,
      venue_capacity: Number.isFinite(capacity) ? capacity : 0,
      host_email: host,
      reminder_gap_minutes: Number.isFinite(gap) ? gap : 0,
      rsvp_window_minutes: Number.isFinite(window) ? window : 0,
      row,
    };
  }

  // ---- Replies (optional) ------------------------------------------------
  const replies: Reply[] = [];
  const guestIds = new Set(guests.map((g) => g.guest_id));
  let replyRows: RawRow[] = [];
  let replySource: string | null = replySheet ? replySheet.name : null;
  if (opts.replyOverride !== undefined && opts.replyOverride !== null) {
    replySource = "replies field";
    if (!Array.isArray(opts.replyOverride)) {
      warnings.push({ code: "REPLY_OVERRIDE_NOT_LIST", message: "The replies field must be a JSON array; it was ignored." });
    } else {
      replyRows = opts.replyOverride.map((o, i) => {
        const obj = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
        const s = (x: unknown) => (x === undefined || x === null ? "" : String(x).trim());
        return {
          row: i + 1,
          values: {
            guest_id: s(obj.guest_id),
            minutes_after_start: s(obj.minutes_after_start ?? obj.minute ?? obj.minutes),
            reply: s(obj.reply ?? obj.text ?? obj.message),
          },
        };
      });
    }
  } else if (replySheet) {
    replyRows = replySheet.rows;
  }
  replyRows.forEach(({ row, values }, idx) => {
    const id = values.guest_id ?? "";
    const text = values.reply ?? "";
    const where = `Reply on row ${row}`;
    if (!id || !guestIds.has(id)) {
      warnings.push({ code: "REPLY_UNKNOWN_GUEST", sheet: replySheet?.name, row, message: `${where} refers to unknown guest "${id}"; ignored.` });
      return;
    }
    if (!text) {
      warnings.push({ code: "EMPTY_REPLY", sheet: replySheet?.name, row, message: `${where} from ${id} is empty; ignored.` });
      return;
    }
    const minRaw = values.minutes_after_start ?? "";
    const minute = minRaw === "" ? 0 : Number(minRaw);
    if (!Number.isFinite(minute) || minute < 0) {
      warnings.push({ code: "INVALID_REPLY_MINUTE", sheet: replySheet?.name, row, message: `${where} from ${id} has an invalid minute "${minRaw}"; ignored.` });
      return;
    }
    replies.push({ guest_id: id, minute, text, order: row || idx + 1 });
  });

  const ok = errors.length === 0;
  return {
    ok,
    errors,
    warnings,
    guests,
    event,
    replies,
    sheets: {
      guests: guestSheet?.name ?? null,
      event: eventSheet?.name ?? null,
      replies: replySource,
    },
  };
}
