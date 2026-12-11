import { mailAllowlist, mailConfigured, recipientAllowed, sendViaResend } from "../../../lib/mail.ts";

// Optional: email a finished result to an allowlisted address. Not used by /api/process.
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

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS });
}

export async function GET(): Promise<Response> {
  return json({
    enabled: mailConfigured(),
    usage:
      'POST {"to":"you@example.com","emails":[{"subject":"[EV-01] Final headcount","body":"..."}]}. The recipient must be on the server MAIL_ALLOWLIST.',
  });
}

export async function POST(req: Request): Promise<Response> {
  try {
    if (!mailConfigured()) {
      return json(
        { ok: false, error: "MAIL_NOT_CONFIGURED", message: "Real email is not switched on for this deployment. Results are still shown on the page." },
        503,
      );
    }
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "BAD_JSON", message: "The request body is not valid JSON." }, 400);
    }
    const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
    const to = typeof b.to === "string" ? b.to.trim() : "";
    if (!recipientAllowed(to)) {
      return json(
        {
          ok: false,
          error: "RECIPIENT_NOT_ALLOWED",
          message: `Real email can only be sent to addresses on this deployment's allowlist (${mailAllowlist().length} configured).`,
        },
        403,
      );
    }
    const raw = Array.isArray(b.emails) ? b.emails : [];
    const emails = raw
      .map((e) => (e && typeof e === "object" ? (e as Record<string, unknown>) : {}))
      .filter((e) => typeof e.subject === "string" && typeof e.body === "string" && e.subject.startsWith("["))
      .slice(0, 5)
      .map((e) => ({ subject: (e.subject as string).slice(0, 200), body: (e.body as string).slice(0, 20000) }));
    if (emails.length === 0) {
      return json({ ok: false, error: "NO_EMAILS", message: 'Send at least one email: {"subject":"[EV-01] ...","body":"..."}.' }, 400);
    }
    const results = [];
    for (const e of emails) {
      const r = await sendViaResend(to, e.subject, e.body);
      results.push({ subject: e.subject, ok: r.ok, detail: r.detail });
    }
    const sent = results.filter((r) => r.ok).length;
    return json({ ok: sent === results.length, sent, failed: results.length - sent, results }, sent === results.length ? 200 : 502);
  } catch (err) {
    console.error("send route failed", err);
    return json({ ok: false, error: "INTERNAL_ERROR", message: "Something went wrong on the server. No email was sent." }, 500);
  }
}
