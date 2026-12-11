// Optional real email, sent through Resend. Off unless RESEND_API_KEY and MAIL_ALLOWLIST are set.
// Safety: mail is only ever sent to an address on MAIL_ALLOWLIST, so the endpoint cannot be
// used to email guests, hosts or anyone else named in an uploaded file.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function mailAllowlist(): string[] {
  return (process.env.MAIL_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function mailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim()) && mailAllowlist().length > 0;
}

export function recipientAllowed(to: string): boolean {
  return EMAIL_RE.test(to.trim()) && mailAllowlist().includes(to.trim().toLowerCase());
}

export async function sendViaResend(
  to: string,
  subject: string,
  text: string,
): Promise<{ ok: boolean; status: number; detail: string }> {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return { ok: false, status: 503, detail: "RESEND_API_KEY is not set" };
  const from = process.env.MAIL_FROM?.trim() || "Basil & Brass Events <onboarding@resend.dev>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) return { ok: true, status: res.status, detail: "sent" };
    let detail = `Resend returned HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) detail += `: ${body.message}`;
    } catch {
      // keep the generic detail
    }
    return { ok: false, status: res.status, detail };
  } catch (err) {
    return { ok: false, status: 502, detail: err instanceof Error ? err.message : String(err) };
  }
}
