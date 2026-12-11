# Basil & Brass Events: getting the headcount right

**Live:** https://basil-brass-events-manav.vercel.app (open, no login)  
**Repo:** https://github.com/manavmehta2001/basil-brass-events

A Next.js app that turns one event's guest list into a reliable headcount, a dietary summary, and the emails that produce them. The host uploads an Excel workbook. The app runs the whole RSVP timeline on a virtual clock, reads guest replies with Google Gemini (with a keyword fallback), and returns the outbox plus one **Final headcount** email for the host. Nobody has to chase guests, and the caterer is never contacted.

- Stack: Next.js 15.5 App Router, TypeScript, `exceljs`, `zod` v4, Google Gemini REST.
- Core logic is plain TypeScript under `lib/`, so it runs in Node with `node --experimental-strip-types`.

## What it does

1. **Reads the workbook.** Finds the `Guests`, `Event` and optional `Replies` sheets by name (case-insensitive), or by sniffing the headers. Normalises cell values (rich text, hyperlinks, formula results) and headers.
2. **Validates.** Blocking errors stop the run and send nothing to guests. Warnings never block.
3. **Invites everyone at minute 0** with the three questions: coming? bringing anyone? dietary needs?
4. **Runs the timeline.** Replies and reminders play out in minute order.
   - Reminders go to non-repliers at `k × reminder_gap_minutes` while that is before the window closes. Each guest gets at most 2.
   - Declined and opted-out guests are never emailed again.
   - An unclear reply gets exactly one clarification. No answer means not attending.
   - Replies after the window are recorded as ignored.
5. **Seats guests at close.** VIPs come first, then earlier repliers. Parties are seated greedily, so a smaller later party can take leftover seats. Anyone who does not fit is waitlisted and told so.
6. **Escalates silent VIPs** to the host at window close: subject `[EV-01] ESCALATION [G004]`.
7. **Sends the final headcount** to the host in one email, subject `[EV-01] Final headcount`.

Every email subject starts with the event ID in brackets.

## Input format

One `.xlsx` file per event.

**Sheet `Guests`:** `guest_id`, `name`, `email`, `vip` (Yes/No)

| guest_id | name | email | vip |
|---|---|---|---|
| G001 | Neha Joshi | neha.joshi@example.com | Yes |

**Sheet `Event`** (one row): `event_id`, `event_name`, `venue_capacity`, `host_email`, `reminder_gap_minutes`, `rsvp_window_minutes`

| event_id | event_name | venue_capacity | host_email | reminder_gap_minutes | rsvp_window_minutes |
|---|---|---|---|---|---|
| EV-01 | Annual Client Dinner | 60 | host@example.com | 15 | 45 |

**Sheet `Replies`** (optional): `guest_id`, `minutes_after_start`, `reply`. A guest may reply more than once. Without this sheet, everyone ends `NO_REPLY` and silent VIPs are escalated. Replies can also be sent through the API or the UI's reply editor, which replace the sheet's replies for that run.

Headers are matched after lowercasing and turning spaces into underscores, so `Guest ID` works as `guest_id`.

### VIP values

`yes`, `y`, `true`, `1`, `vip` mean VIP. `no`, `n`, `false`, `0` or blank mean not VIP. Anything else is treated as not VIP, with an `UNCLEAR_VIP` warning.

## Output

Final headcount email:

```
G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | WAITLISTED | 0
G004 | NO_REPLY | 0
Total headcount (including plus-ones): 2
Dietary requirements:
Vegetarian: 2
```

Seats are `1 + plus_ones` for ATTENDING and 0 otherwise. The dietary section reads `None` when nobody has a requirement.

## API

`POST /api/process` accepts three input forms:

| Form | Content-Type | Body |
|---|---|---|
| Multipart | `multipart/form-data` | the `.xlsx` in any file field, plus an optional `replies` field (JSON array) that replaces the sheet's replies |
| Raw workbook | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` | the file bytes |
| JSON | `application/json` | `{"guests": [...], "event": {...}, "replies": [...]}` |

Responses:

- **200** with `ok: true`: event, guests, emails, escalations, `final_headcount`, `final_headcount_text`, `summary`, `parser`, `model`.
- **400** with `ok: false`: `error` is `INVALID_ROSTER`, `NO_FILE` or `BAD_JSON`. Invalid rosters include `errors`, `warnings` and a `host_notification` preview. `guests_emailed` is always 0.
- **500** with `ok: false`: `INTERNAL_ERROR`. Nothing is sent to guests.

`GET /api/process` returns the usage docs as JSON.

```bash
# the sample scenario
curl -X POST https://basil-brass-events-manav.vercel.app/api/process \
  -F file=@public/samples/full-scenario.xlsx

# replace the sheet's replies for one run
curl -X POST https://basil-brass-events-manav.vercel.app/api/process \
  -F file=@public/samples/full-scenario.xlsx \
  -F 'replies=[{"guest_id":"G009","minute":20,"text":"yes, just me"}]'

# JSON
curl -X POST https://basil-brass-events-manav.vercel.app/api/process \
  -H 'Content-Type: application/json' \
  -d '{"guests":[{"guest_id":"G001","name":"Neha Joshi","email":"neha.joshi@example.com","vip":"Yes"}],"event":{"event_id":"EV-01","event_name":"Annual Client Dinner","venue_capacity":60,"host_email":"host@example.com","reminder_gap_minutes":15,"rsvp_window_minutes":45},"replies":[{"guest_id":"G001","minute":5,"text":"Yes, bringing my wife"}]}'
```

### Error codes

Blocking (the run is rejected, nothing is sent):

`UNREADABLE_FILE`, `MISSING_GUESTS_SHEET`, `MISSING_EVENT_SHEET`, `EMPTY_GUEST_LIST`, `EMPTY_EVENT_SHEET`, `MISSING_GUEST_ID`, `DUPLICATE_GUEST_ID`, `MISSING_GUEST_EMAIL`, `INVALID_GUEST_EMAIL`, `MISSING_EVENT_ID`, `MISSING_HOST_EMAIL`, `INVALID_HOST_EMAIL`, `INVALID_CAPACITY`, `INVALID_REMINDER_GAP`, `INVALID_RSVP_WINDOW`

HTTP-level: `NO_FILE`, `BAD_JSON`, `INTERNAL_ERROR`

Warnings (non-blocking): `MULTIPLE_EVENT_ROWS`, `MISSING_EVENT_NAME`, `NO_REMINDERS_POSSIBLE`, `WINDOW_OVER_TWO_HOURS`, `DUPLICATE_GUEST_EMAIL`, `MISSING_GUEST_NAME`, `UNCLEAR_VIP`, `REPLY_UNKNOWN_GUEST`, `EMPTY_REPLY`, `INVALID_REPLY_MINUTE`, `REPLY_OVERRIDE_NOT_LIST`

## AI and the fallback

- Replies are read with Gemini (`generateContent`, JSON response schema, temperature 0). The default model is `gemini-3.5-flash-lite`. If a model returns 404, the app lists models and picks the newest stable flash model. Set `GEMINI_MODEL` to override.
- Replies go in batches of 40, in parallel, with a 45 s timeout each.
- Reply text is treated as data. The system prompt says so.
- If there is no key, an HTTP error or a parse error, every reply is read with keyword rules, and `parser_note` says why. The app never fails because of the AI.
- Set `DISABLE_AI=1` to skip the AI entirely. Tests use this.

Environment variables:

| Name | Purpose |
|---|---|
| `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) | Gemini key. Set in Vercel as a secret, never in the repo. |
| `GEMINI_MODEL` | Optional model override |
| `DISABLE_AI=1` | Use keyword rules only |

## Optional real email

The app simulates every email by default. A small optional feature can send the **final headcount and any VIP escalation** as real email to one address you control.

- The "Email this result" card on the results page calls `POST /api/send`.
- It is off unless both `RESEND_API_KEY` and `MAIL_ALLOWLIST` are set. The recipient must be on `MAIL_ALLOWLIST` (comma-separated), so guests and hosts named in an uploaded file are never emailed.
- `MAIL_FROM` is optional. The default sender is Resend's `onboarding@resend.dev`, which can only deliver to the address that owns the Resend account.
- `POST /api/process` never sends real email.

| Name | Purpose |
|---|---|
| `RESEND_API_KEY` | Resend key. Set in Vercel as a secret. |
| `MAIL_ALLOWLIST` | Addresses real email may be sent to, comma-separated |
| `MAIL_FROM` | Optional sender address |

## Run locally

Requires Node 20 or newer.

```bash
npm install
npm run samples     # regenerate public/samples/*.xlsx
npm test            # runs every sample and the edge cases, with AI disabled
npm run build
npm start           # http://localhost:3000
```

For development, use `npm run dev`. To try the AI path locally, set `GEMINI_API_KEY` first.

## Code map

```
app/
  page.tsx                 client UI: upload, reply editor, results, samples, API docs
  layout.tsx, globals.css  light and dark theme, phone-width layout
  api/process/route.ts     POST (3 input forms), GET (usage), CORS, 60 s limit, never crashes
lib/
  types.ts                 shared types
  roster.ts                read .xlsx, normalise cells and headers, validate with error codes
  interpret.ts             Gemini reader, keyword fallback, dietary normaliser
  engine.ts                RSVP simulation on a virtual clock, seating, final headcount
  run.ts                   validate -> interpret -> simulate; INVALID_ROSTER envelope
scripts/
  make-samples.mjs         writes public/samples/*.xlsx
  test.ts                  29 checks: samples, invalid files, garbage, edge cases
public/samples/            sample workbooks (official template, full scenario, four invalid)
COMPONENT_MAP.md           architecture grid and flowchart
DEMO_SCRIPT.md             demo steps
VOICEOVER_SCRIPT.md        four-minute narration with on-screen actions
```

## Notes on the rules

- Silent VIPs are not counted and the host is told at window close.
- A reply that arrives after the window is recorded, marked ignored, and changes nothing.
- A guest who has already said they are attending and then sends an unclear reply still gets the one clarification email. The engine follows the brief literally here.
- Keyword rules are a fallback. They are simpler than the AI and can miss phrasing the AI would catch.
