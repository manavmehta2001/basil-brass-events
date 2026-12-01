import { processRoster, type RunSource } from "../../../lib/run.ts";

// Node runtime: exceljs needs Node APIs. Keep the 60s limit (AI calls use 45s).
export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: CORS });
}

function badInput(code: "NO_FILE" | "BAD_JSON", message: string): Response {
  return json({ ok: false, error: code, message, guests_emailed: 0 }, 400);
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

export async function GET(): Promise<Response> {
  return json(USAGE);
}

export async function POST(req: Request): Promise<Response> {
  try {
    const type = req.headers.get("content-type") ?? "";
    let source: RunSource;
    let replies: unknown = undefined;

    if (type.includes("multipart/form-data")) {
      const form = await req.formData();
      let file: File | null = null;
      for (const [key, value] of form.entries()) {
        if (key === "replies" && typeof value === "string") {
          try {
            replies = JSON.parse(value);
          } catch {
            return badInput("BAD_JSON", 'The "replies" field must be a JSON array, e.g. [{"guest_id":"G002","minute":10,"text":"Yes"}].');
          }
        } else if (!file && typeof value !== "string") {
          file = value;
        }
      }
      if (!file) return badInput("NO_FILE", "No file was attached. Send the .xlsx as a multipart field, e.g. curl -F file=@event.xlsx.");
      source = { kind: "xlsx", data: new Uint8Array(await file.arrayBuffer()) };
    } else if (type.includes("application/json")) {
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return badInput("BAD_JSON", "The request body is not valid JSON.");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return badInput("BAD_JSON", 'The JSON body must be an object with "guests" and "event" keys.');
      }
      source = { kind: "json", body };
    } else {
      const data = new Uint8Array(await req.arrayBuffer());
      if (data.byteLength === 0) {
        return badInput("NO_FILE", "The request body is empty. Send an .xlsx file, a multipart form with a file, or JSON.");
      }
      source = { kind: "xlsx", data };
    }

    const result = await processRoster(source, { replies });
    return json(result, result.ok ? 200 : 400);
  } catch (err) {
    console.error("process route failed", err);
    return json(
      {
        ok: false,
        error: "INTERNAL_ERROR",
        message: "Something went wrong on the server. Nothing was sent to guests. Please try again.",
        guests_emailed: 0,
      },
      500,
    );
  }
}

const USAGE = {
  name: "Basil & Brass headcount API",
  description:
    "POST an event's guest list and get back the full simulated RSVP timeline, the outbox, and the final headcount email for the host.",
  endpoint: "POST /api/process",
  inputs: {
    multipart: "multipart/form-data with the .xlsx in any file field, plus an optional `replies` field holding a JSON array that replaces the sheet's Replies.",
    raw_xlsx: "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet with the file bytes as the body.",
    json: '{"guests":[{"guest_id":"G001","name":"Neha Joshi","email":"neha.joshi@example.com","vip":"Yes"}],"event":{"event_id":"EV-01","event_name":"Annual Client Dinner","venue_capacity":60,"host_email":"host@example.com","reminder_gap_minutes":15,"rsvp_window_minutes":45},"replies":[{"guest_id":"G001","minute":5,"text":"Yes, bringing my wife"}]}',
  },
  replies_format: '[{"guest_id":"G002","minute":10,"text":"Yes, I will bring my wife. We are both vegetarian."}]',
  responses: {
    200: "ok:true with event, guests, emails, escalations, final_headcount, final_headcount_text, summary, parser, model.",
    400: "ok:false with error INVALID_ROSTER (errors, warnings, host_notification), NO_FILE or BAD_JSON. Nothing is sent to guests.",
    500: "ok:false with error INTERNAL_ERROR.",
  },
  error_codes: [
    "UNREADABLE_FILE",
    "MISSING_GUESTS_SHEET",
    "MISSING_EVENT_SHEET",
    "EMPTY_GUEST_LIST",
    "EMPTY_EVENT_SHEET",
    "MISSING_GUEST_ID",
    "DUPLICATE_GUEST_ID",
    "MISSING_GUEST_EMAIL",
    "INVALID_GUEST_EMAIL",
    "MISSING_EVENT_ID",
    "MISSING_HOST_EMAIL",
    "INVALID_HOST_EMAIL",
    "INVALID_CAPACITY",
    "INVALID_REMINDER_GAP",
    "INVALID_RSVP_WINDOW",
    "NO_FILE",
    "BAD_JSON",
    "INTERNAL_ERROR",
  ],
  warning_codes: [
    "MULTIPLE_EVENT_ROWS",
    "MISSING_EVENT_NAME",
    "NO_REMINDERS_POSSIBLE",
    "WINDOW_OVER_TWO_HOURS",
    "DUPLICATE_GUEST_EMAIL",
    "MISSING_GUEST_NAME",
    "UNCLEAR_VIP",
    "REPLY_UNKNOWN_GUEST",
    "EMPTY_REPLY",
    "INVALID_REPLY_MINUTE",
    "REPLY_OVERRIDE_NOT_LIST",
  ],
  curl_examples: {
    xlsx: "curl -X POST https://<your-app>.vercel.app/api/process -F file=@public/samples/full-scenario.xlsx",
    replies_override:
      "curl -X POST https://<your-app>.vercel.app/api/process -F file=@public/samples/full-scenario.xlsx -F 'replies=[{\"guest_id\":\"G009\",\"minute\":20,\"text\":\"yes, just me\"}]'",
    json:
      "curl -X POST https://<your-app>.vercel.app/api/process -H 'Content-Type: application/json' -d '{\"guests\":[{\"guest_id\":\"G001\",\"name\":\"Neha Joshi\",\"email\":\"neha.joshi@example.com\",\"vip\":\"Yes\"}],\"event\":{\"event_id\":\"EV-01\",\"event_name\":\"Annual Client Dinner\",\"venue_capacity\":60,\"host_email\":\"host@example.com\",\"reminder_gap_minutes\":15,\"rsvp_window_minutes\":45},\"replies\":[{\"guest_id\":\"G001\",\"minute\":5,\"text\":\"Yes, just me\"}]}'",
  },
};
