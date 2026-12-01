# Component map

How one upload becomes one headcount email. Read the grid left to right: each stage feeds the next. Processing is kept apart from the AI, which only reads text. The host is the human review gate: nothing reaches guests until a valid roster passes, and the final headcount always goes to the host.

## Grid

| Actor | Trigger | Input | Context | Processing | AI | Output |
|---|---|---|---|---|---|---|
| **Host** | `[H1]` uploads `.xlsx` (or pastes JSON / a reply) | `[H1]` workbook bytes | `[C1]` event row, `[C2]` guest list | (review gate, reads the result) | - | `[O5]` final headcount email |
| **Web app** | `[W1]` drop or Run button | `[I1]` multipart `POST /api/process` | `[C3]` reply editor rows | `[P1]` route parses the input form | - | `[O1]` results page |
| **Validator** | `[V1]` every request | `[I1]` raw sheets | `[C1]`, `[C2]`, `[C4]` replies sheet | `[P2]` `lib/roster.ts` error and warning checks | - | `[O2]` ok, or `INVALID_ROSTER` |
| **RSVP engine** | `[E1]` roster is valid | `[O2]` guests, event, replies | `[C5]` virtual clock, `[C6]` capacity | `[P3]` `lib/engine.ts` timeline, seating, close | reads `[A1]` via interpretations | `[O3]` emails, statuses, final headcount |
| **Guests** | `[G1]` invite at minute 0; reminders; confirmations | `[O3]` outbox | `[C7]` contact flags | - | - | `[G2]` replies (inbound) |
| **Gemini** | `[A0]` replies batch, up to 40 | `[P4]` `lib/interpret.ts` request | `[C8]` `GEMINI_API_KEY`, model | `[A1]` JSON schema reply | `[A1]` intent, plus-ones, dietary, do-not-contact | `[A2]` interpretation, or failure |
| **Keyword fallback** | `[K0]` no key, HTTP or parse error | reply text | - | `[K1]` regex rules, same output shape | - | `[K2]` interpretation, with `parser_note` |

Legend: `[H*]` human, `[W*]` web, `[V*]` validator, `[E*]` engine, `[G*]` guests, `[A*]` AI, `[K*]` keyword, `[P*]` processing, `[O*]` output, `[C*]` context, `[I*]` input.

## Boxes and arrows

```mermaid
flowchart LR
  H1([Host uploads .xlsx or JSON]) --> W1[Web app / route<br/>app/api/process]
  W1 -->|I1 parse input form| V1[Validator<br/>lib/roster.ts]
  C1[(Event row)] --> V1
  C2[(Guests sheet)] --> V1
  C4[(Replies sheet / reply editor)] --> V1
  V1 -->|O2 invalid: INVALID_ROSTER| HN[Host notice only<br/>nothing sent to guests]
  V1 -->|O2 ok| I2[Interpret replies<br/>lib/interpret.ts]
  I2 -->|A0 batches of 40| A1[Gemini<br/>generateContent]
  I2 -->|K0 no key / error| K1[Keyword fallback<br/>same output shape]
  A1 --> P4{{Interpretation<br/>intent, plus-ones, dietary, DNC}}
  K1 --> P4
  P4 --> E1[RSVP engine<br/>lib/engine.ts]
  C5[(Virtual clock<br/>minute 0 = upload)] --> E1
  C6[(venue_capacity)] --> E1
  E1 -->|G1 invites, reminders, clarifications, confirmations| G2[[Guests<br/>email only]]
  G2 -.->|replies| E1
  E1 -->|VIP silent| ESC[Host escalation]
  E1 -->|O5 final headcount| H2([Host: one email])
  E1 -->|O1 results| UI[Results page<br/>app/page.tsx]
  UI --> H1
```

Notes on the diagram:

- The caterer is not on the diagram because the system never contacts them.
- `P4` is the hand-off line between AI and processing. Everything after it is deterministic and tested with `DISABLE_AI=1`.

## Context sources

- **Event row:** `event_id`, `event_name`, `venue_capacity`, `host_email`, `reminder_gap_minutes`, `rsvp_window_minutes`.
- **Guests sheet:** `guest_id`, `name`, `email`, `vip`.
- **Replies:** the optional sheet, or the `replies` field, which replaces it for one run.
- **Virtual clock:** minute 0 is the upload. Emails carry an ISO `at` timestamp built from the start time.
- **Contact flags:** do-not-contact, set by a reply or an opt-out. Checked before any reminder, clarification, confirmation or waitlist email.
- **AI configuration:** `GEMINI_API_KEY` (or `GOOGLE_API_KEY`), optional `GEMINI_MODEL`, `DISABLE_AI`.

## Processing kept separate from AI

1. The AI produces a classification and nothing else. It cannot send emails, change seats, or decide the headcount.
2. Interpretations are cleaned the same way whichever reader produced them: plus-ones clamped 0 to 20, dietary labels normalised and capped at party size, non-attending guests get 0 plus-ones and no dietary entries.
3. The engine decides everything else from the interpretations, using only minutes, capacity, VIP status and the contact flags.

## Human review gate

- The host is the only human. They upload, and they receive the final headcount and any VIP escalation.
- A roster problem sends a host notice only. No guest is emailed.
- The web page shows every email in the outbox and every reply's AI reason, so the host can check the result before acting on it.
