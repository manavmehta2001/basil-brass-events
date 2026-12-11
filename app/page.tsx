"use client";

import { useRef, useState, type DragEvent } from "react";
import type { RunResult } from "../lib/run.ts";

type Ok = Extract<RunResult, { ok: true }>;
type Bad = Extract<RunResult, { ok: false }>;
type ReplyRow = { guest_id: string; minute: string; text: string };

const SAMPLES: { file: string; label: string; note: string }[] = [
  { file: "official-template.xlsx", label: "Official template", note: "The example from the brief: one guest, one event row." },
  { file: "full-scenario.xlsx", label: "Full scenario", note: "10 guests, capacity 8, VIPs G001/G004/G008, replies covering every tricky case." },
  { file: "invalid-missing-event-sheet.xlsx", label: "Invalid: no Event sheet", note: "Should be rejected, nothing sent." },
  { file: "invalid-empty-guest-list.xlsx", label: "Invalid: empty guest list", note: "Should be rejected, nothing sent." },
  { file: "invalid-guest-no-email.xlsx", label: "Invalid: guest without email", note: "Should be rejected, nothing sent." },
  { file: "invalid-no-host-email.xlsx", label: "Invalid: no host email", note: "Should be rejected, nothing sent." },
];

const CURL = `curl -X POST https://<your-app>.vercel.app/api/process \\
  -F file=@public/samples/full-scenario.xlsx

# optional: replace the sheet's replies with your own
curl -X POST https://<your-app>.vercel.app/api/process \\
  -F file=@public/samples/full-scenario.xlsx \\
  -F 'replies=[{"guest_id":"G009","minute":20,"text":"yes, just me"}]'`;

const PILL: Record<string, string> = {
  ATTENDING: "pill pill-ok",
  WAITLISTED: "pill pill-warn",
  DECLINED: "pill pill-muted",
  NO_REPLY: "pill pill-bad",
};

async function readJson(res: Response): Promise<RunResult> {
  const text = await res.text();
  try {
    return JSON.parse(text) as RunResult;
  } catch {
    throw new Error(`The server returned something unexpected (HTTP ${res.status}).`);
  }
}

export default function Page() {
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<ReplyRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [sampleBusy, setSampleBusy] = useState("");
  const [result, setResult] = useState<RunResult | null>(null);
  const [transportError, setTransportError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function choose(f: File | null | undefined) {
    if (!f) return;
    setFile(f);
    setResult(null);
    setTransportError(null);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    choose(e.dataTransfer.files?.[0]);
  }

  async function loadSample(name: string) {
    setSampleBusy(name);
    setTransportError(null);
    try {
      const res = await fetch(`/samples/${name}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      choose(new File([blob], name, { type: blob.type || "application/octet-stream" }));
    } catch (err) {
      setTransportError(`Could not load ${name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSampleBusy("");
    }
  }

  async function run() {
    if (!file) {
      setTransportError("Choose an .xlsx file first: drop it in the box, pick it, or load a sample.");
      return;
    }
    setBusy(true);
    setTransportError(null);
    const fd = new FormData();
    fd.append("file", file, file.name);
    const replies = rows
      .filter((r) => r.guest_id.trim() && r.text.trim())
      .map((r) => ({ guest_id: r.guest_id.trim(), minute: Number(r.minute) || 0, text: r.text.trim() }));
    if (replies.length > 0) fd.append("replies", JSON.stringify(replies));
    try {
      const res = await fetch("/api/process", { method: "POST", body: fd });
      setResult(await readJson(res));
    } catch (err) {
      setTransportError(`The request failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  const valid = result && result.ok ? (result as Ok) : null;
  const invalid = result && !result.ok ? (result as Bad) : null;

  return (
    <main className="wrap">
      <header className="masthead">
        <p className="eyebrow">Basil &amp; Brass Events</p>
        <h1>Getting the headcount right</h1>
        <p className="lede">
          Upload one event&apos;s guest list. Every guest is emailed once, reminders go out on schedule, replies are
          read (by AI, with a rules fallback), and the host gets one final headcount. Simulated instantly on a virtual clock.
        </p>
      </header>

      <section className="card">
        <h2>1. Upload the event workbook</h2>
        <div
          className={`drop ${dragging ? "drop-on" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            hidden
            onChange={(e) => choose(e.target.files?.[0])}
          />
          {file ? (
            <>
              <strong>{file.name}</strong>
              <span className="muted"> · {(file.size / 1024).toFixed(1)} KB · click or drop to replace</span>
            </>
          ) : (
            <>
              <strong>Drop an .xlsx here</strong>
              <span className="muted"> or click to choose a file</span>
            </>
          )}
        </div>

        <div className="samples-row">
          <span className="muted">Try a sample:</span>
          {SAMPLES.map((s) => (
            <button
              key={s.file}
              type="button"
              className="chip"
              disabled={sampleBusy !== ""}
              onClick={() => loadSample(s.file)}
              title={s.note}
            >
              {sampleBusy === s.file ? "Loading..." : s.label}
            </button>
          ))}
        </div>

        <details className="editor">
          <summary>Reply editor (optional): {rows.length ? `${rows.length} row(s)` : "none"}</summary>
          <p className="muted small">
            Rows that have a guest ID and text replace the Replies sheet for this run. Minute = minutes after the invitation is sent.
          </p>
          {rows.map((r, i) => (
            <div className="reply-row" key={i}>
              <input
                aria-label="guest id"
                placeholder="guest_id"
                value={r.guest_id}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, guest_id: e.target.value } : x)))}
              />
              <input
                aria-label="minute"
                placeholder="minute"
                inputMode="numeric"
                value={r.minute}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, minute: e.target.value } : x)))}
              />
              <input
                aria-label="reply text"
                placeholder="reply text"
                value={r.text}
                onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
              />
              <button type="button" className="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            className="ghost"
            onClick={() => setRows([...rows, { guest_id: "", minute: "5", text: "" }])}
          >
            + Add reply
          </button>
        </details>

        <div className="actions">
          <button type="button" className="primary" onClick={run} disabled={busy || !file}>
            {busy ? "Running the simulation..." : "Run"}
          </button>
          {transportError && <span className="error-text">{transportError}</span>}
        </div>
      </section>

      {valid && <ValidResult r={valid} />}
      {invalid && <InvalidResult r={invalid} />}

      <section className="card">
        <h2>Sample files</h2>
        <p className="muted small">Download and try them, or use the buttons above to run them directly.</p>
        <ul className="downloads">
          {SAMPLES.map((s) => (
            <li key={s.file}>
              <a href={`/samples/${s.file}`} download>
                {s.file}
              </a>
              <span className="muted small"> {s.note}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>API</h2>
        <p>
          <code>POST /api/process</code> accepts a multipart upload (any file field), a raw .xlsx body, or JSON{" "}
          <code>{"{guests, event, replies?}"}</code>. <code>GET /api/process</code> returns the full usage docs.
          Valid rosters return 200 with <code>ok: true</code>; invalid ones return 400 with <code>ok: false</code>.
        </p>
        <pre className="code">{CURL}</pre>
      </section>

      <footer className="foot muted small">
        Guests are reached by email only. This app never contacts the caterer.
      </footer>
    </main>
  );
}

function ValidResult({ r }: { r: Ok }) {
  const s = r.summary;
  const reader =
    r.parser === "gemini" ? `Gemini (${r.model ?? "model unknown"})` : "keyword rules (no AI)";
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(r.final_headcount_text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <section className="banner banner-ok">
        <div>
          <strong>
            {r.event.event_id} · {r.event.event_name}
          </strong>
          <div className="small">
            {s.emails_sent} emails sent ({s.guest_emails_sent} to guests). Replies read by {reader}.
          </div>
          {r.parser_note && <div className="small">Note: {r.parser_note}</div>}
        </div>
      </section>

      {r.warnings.length > 0 && (
        <section className="card card-warn">
          <h3>Warnings (nothing blocked)</h3>
          <ul>
            {r.warnings.map((w, i) => (
              <li key={i}>
                <code>{w.code}</code> {w.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="tiles">
        <Tile label="Headcount" value={`${s.total_headcount} / ${s.capacity}`} sub={`${s.seats_left} seat(s) left`} />
        <Tile label="Attending" value={String(s.attending)} />
        <Tile label="Waitlisted" value={String(s.waitlisted)} />
        <Tile label="Declined" value={String(s.declined)} />
        <Tile label="No reply" value={String(s.no_reply)} />
        <Tile label="VIP escalations" value={String(s.vip_escalations)} />
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Final headcount email</h2>
          <button type="button" className="ghost" onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <p className="small muted">
          To {r.final_headcount.to} · Subject: <code>{r.final_headcount.subject}</code>
        </p>
        <pre className="mono">{r.final_headcount_text}</pre>
      </section>

      <EmailCard r={r} />

      {r.escalations.length > 0 && (
        <section className="escalations">
          {r.escalations.map((e) => (
            <div className="card card-bad" key={e.subject}>
              <strong>{e.subject}</strong>
              <p className="small">{e.body}</p>
            </div>
          ))}
        </section>
      )}

      <section className="card">
        <h2>Guests</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Guest</th>
                <th>Status</th>
                <th>Seats</th>
                <th>Dietary</th>
                <th>Note</th>
                <th>Flags</th>
                <th>Replies (AI reading)</th>
              </tr>
            </thead>
            <tbody>
              {r.guests.map((g) => (
                <tr key={g.guest_id}>
                  <td>
                    <strong>{g.guest_id}</strong> {g.name}
                    {g.vip && <span className="vip"> VIP</span>}
                    <div className="small muted">{g.email}</div>
                  </td>
                  <td>
                    <span className={PILL[g.status] ?? "pill"}>{g.status}</span>
                  </td>
                  <td className="num">{g.seats}</td>
                  <td>{g.dietary.length ? g.dietary.join(", ") : "None"}</td>
                  <td className="small">{g.note}</td>
                  <td className="small">
                    {g.flags.reminders_sent > 0 && <div>{g.flags.reminders_sent} reminder(s)</div>}
                    {g.flags.clarification_sent && <div>Clarification sent</div>}
                    {g.flags.awaiting_clarification && <div>Awaiting clarification</div>}
                    {g.flags.do_not_contact && <div>Do not contact</div>}
                    {g.flags.escalated && <div className="bad-text">Escalated</div>}
                  </td>
                  <td className="small">
                    {g.replies.length === 0 && <span className="muted">no reply</span>}
                    {g.replies.map((rep, i) => (
                      <div key={i} className="reply-cell">
                        <div>
                          <span className="muted">t={rep.minute}</span> &ldquo;{rep.text}&rdquo;
                        </div>
                        <div>
                          → <strong>{rep.intent}</strong>
                          {rep.plus_ones > 0 && ` +${rep.plus_ones}`}
                          {rep.ignored && <span className="bad-text"> (ignored)</span>}
                        </div>
                        <div className="muted">{rep.reason}</div>
                        {rep.note && <div className="muted">{rep.note}</div>}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <details className="card outbox">
        <summary>
          <strong>Outbox: {r.emails.length} emails</strong> (collapsed)
        </summary>
        <ul className="emails">
          {r.emails.map((e, i) => (
            <li key={i}>
              <div className="small">
                t={e.minute} min · to <code>{e.to}</code> · {e.type}
              </div>
              <div>
                <strong>{e.subject}</strong>
              </div>
              <pre className="mono small">{e.body}</pre>
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

function EmailCard({ r }: { r: Ok }) {
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function send() {
    setBusy(true);
    setMsg(null);
    const emails = r.emails
      .filter((e) => e.type === "final_headcount" || e.type === "escalation")
      .map((e) => ({ subject: e.subject, body: e.body }));
    try {
      const res = await fetch("/api/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ to: to.trim(), emails }),
      });
      const data = (await res.json()) as { ok?: boolean; sent?: number; message?: string; results?: { detail: string; ok: boolean }[] };
      if (data.ok) setMsg({ ok: true, text: `Sent ${data.sent} email(s) to ${to.trim()}. Check the inbox (and spam).` });
      else setMsg({ ok: false, text: data.message ?? data.results?.find((x) => !x.ok)?.detail ?? "The email could not be sent." });
    } catch (err) {
      setMsg({ ok: false, text: `The request failed: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Email this result (optional)</h2>
      <p className="small muted">
        Sends the final headcount and any VIP escalation as real emails. Only addresses on the server&apos;s allowlist
        work; guests and hosts in the uploaded file are never emailed.
      </p>
      <div className="reply-row" style={{ gridTemplateColumns: "1fr auto" }}>
        <input
          aria-label="your email address"
          type="email"
          placeholder="your email address"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <button type="button" className="primary" disabled={busy || !to.trim()} onClick={send}>
          {busy ? "Sending..." : "Email me"}
        </button>
      </div>
      {msg && <p className={msg.ok ? "small" : "small error-text"}>{msg.text}</p>}
    </section>
  );
}

function InvalidResult({ r }: { r: Bad }) {
  return (
    <>
      <section className="banner banner-bad">
        <div>
          <strong>Guest list problem: nothing was sent to guests.</strong>
          <div className="small">{r.message}</div>
        </div>
      </section>

      <section className="card">
        <h2>What to fix</h2>
        <ul>
          {r.errors.map((e, i) => (
            <li key={i}>
              <code>{e.code}</code> {e.message}
            </li>
          ))}
        </ul>
        {r.warnings.length > 0 && (
          <>
            <h3>Warnings</h3>
            <ul>
              {r.warnings.map((w, i) => (
                <li key={i}>
                  <code>{w.code}</code> {w.message}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card">
        <h2>Host notification (preview)</h2>
        {r.host_notification ? (
          <>
            <p className="small muted">
              To <code>{r.host_notification.to}</code> · Subject: <code>{r.host_notification.subject}</code>
            </p>
            <pre className="mono">{r.host_notification.body}</pre>
          </>
        ) : (
          <p className="muted">
            No valid host email was found, so no notification can be sent. Fix the Event sheet&apos;s host_email first.
          </p>
        )}
      </section>
    </>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {sub && <div className="small muted">{sub}</div>}
    </div>
  );
}
