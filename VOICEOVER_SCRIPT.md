# Voiceover script

About 4 minutes at a calm pace (roughly 130 words a minute, so about 520 words). Each block has its on-screen action in brackets. The timings match `DEMO_SCRIPT.md`.

---

**[0:00, landing page, scroll slowly]**
Basil & Brass runs about fifteen dinners and offsites a month. Today an executive emails the guest list, chases non-repliers, and keeps a tally in a spreadsheet. The headcount is wrong about one event in three, and the caterer over-orders by forty to sixty thousand rupees each time. This app takes the guest list and gives the host a reliable headcount, with nobody chasing guests.

**[0:20, click "Official template"]**
Here is the official template: one workbook, two sheets. Guests have an ID, a name, an email and a VIP flag. The Event sheet has one row with the capacity, the host's email, the reminder gap and the RSVP window.

**[0:35, click Run]**
Run it. The banner shows the event, how many emails went out, and which reader interpreted any replies. Here there are no replies, so the only guest is a VIP who never answered.

**[0:55, point at the tiles]**
Headcount is zero of sixty. The VIP has no reply by the deadline, so they are not counted, and the host is told straight away.

**[1:10, click Copy]**
This is the one email the host gets. One line per guest, then the total including plus-ones, then the dietary summary. Copy it and it is exactly the format the caterer needs.

**[1:25, point at the escalation card]**
The escalation is a separate email with the guest's ID in the subject. The system does not guess and does not chase a VIP. It tells the host.

**[1:40, click "Full scenario", then Run]**
Now a fuller case: ten guests, capacity eight, and a Replies sheet with the messy cases that real guests send.

**[1:55, point at the guests table]**
G002 says "I'm bringing my wife, we're both vegetarian". They are seated as a party of two, with two vegetarian meals. G004 is a VIP who writes "maybe, let me check", gets one clarification, and then "still not sure". Counted as not attending. G006 says "please stop emailing me", so they get no further mail. G007 brings a husband and son, a party of three. There is not room, so they are waitlisted and told so.

**[2:30, point at a reply cell]**
Each reply shows what the guest wrote, what the reader decided, and why. Here the reader is Gemini. If the key is missing or the service is down, the same output comes from keyword rules, and the banner says so. The app never fails because of the AI.

**[2:45, expand Outbox]**
Here is the outbox. Look for the clarification to G004 and the waitlist notice to G007. There is no mail to G003, who declined at minute twenty, and none to G006 after they opted out.

**[3:10, click "Invalid: guest without email"]**
Now a bad file. One guest has no email. The app does not guess. It shows the exact problem in red, and it sends nothing to any guest. The host gets one notice explaining what to fix.

**[3:30, scroll to the API section, run the curl command]**
Everything here is also an API. This command posts the same workbook to the live site and gets back the same answer as JSON: `ok: true`, the headcount, the emails, the final text. An invalid file returns status 400 with the error codes.

**[3:50, show the repo and the Vercel deployment]**
The code is in a public GitHub repository, and the Vercel deployment runs the same code. The tests cover every sample and the edge cases: VIP priority, the greedy waitlist, late replies, declined guests, and the gap-and-window rule. Thank you.

---

Word count is about 520. Read it once at your natural pace before recording, and cut any line that does not fit the on-screen step.
