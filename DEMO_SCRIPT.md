# Demo script

Target length: about 4 minutes. The narration is in `VOICEOVER_SCRIPT.md`. Use the live site, not localhost. Have these open before you start: the live URL, the repo, and the sample folder `public/samples/`.

## Setup (before recording)

1. Open the live URL in a clean browser window. Light mode, then switch to dark once to show the theme.
2. Have a terminal ready with the curl commands from the README.
3. Have the Vercel project and the GitHub repo open in tabs, but off-screen.

## Steps

| # | Time | On screen | Action |
|---|---|---|---|
| 1 | 0:00 | Landing page | Show the heading and lede. Scroll slowly past the upload box. |
| 2 | 0:20 | Upload box | Click "Official template". Show the file name appear. |
| 3 | 0:35 | Run button | Click Run. Show the banner: event, emails sent, which reader was used. |
| 4 | 0:55 | Stat tiles | Point at Headcount 1 / 60 and the escalation tile. |
| 5 | 1:10 | Final headcount | Click Copy. Paste into a notes window to show the exact format. |
| 6 | 1:25 | Escalation card | Show `[EV-01] ESCALATION [G001]` and why the silent VIP is not counted. |
| 7 | 1:40 | Upload box | Click "Full scenario". Click Run. |
| 8 | 1:55 | Guests table | Walk through G002 (attending, party of 2, vegetarian x2), G004 (VIP, "maybe" then "still not sure"), G006 (opt-out), G007 (waitlisted party of 3). |
| 9 | 2:30 | Reply cells | Point at one reply: the text, the AI's intent, and the reason. Explain that the reason comes from the model (or the keyword rules, if no key is set). |
| 10 | 2:45 | Outbox | Expand "Outbox". Show the clarification email to G004 and the waitlist email to G007. Show that G006 has no later mail. |
| 11 | 3:10 | Invalid sample | Click "Invalid: guest without email". Show the red banner, the error list, and the host notice preview: nothing sent to guests. |
| 12 | 3:30 | API section | Scroll to the API section. Show the curl block. Run it in the terminal against the live URL. Show `ok: true` and the total in the response. |
| 13 | 3:50 | Repo and Vercel | Show the public GitHub repo and the Vercel deployment. End on the live URL. |

## Checklist

- [ ] Live URL loads with no login.
- [ ] Each sample runs from the page with no error.
- [ ] The invalid sample shows the red banner and no guest email.
- [ ] The curl command returns 200 for a valid file.
- [ ] The video is set to viewable (unlisted or public) before the link is shared.
