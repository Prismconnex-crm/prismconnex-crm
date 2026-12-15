# Sequence Studio — user guide

Sequence Studio sends personalised, multi-step email outreach from your own connected mailbox and stops automatically when someone replies, books a meeting, bounces or unsubscribes. This guide is for the people who run it. The engineering and operator detail lives in [sequence-studio-setup.md](sequence-studio-setup.md).

## Setup guide (the eight steps on the dashboard)

The **Set up Sequence Studio** card shows `x of 8 done · %`, a progress bar and the **Next** step with its button. Expand it to see every step as *Done*, *To do* or *Blocked* (with the reason). Progress is computed on the server from real data, so it is the same after a refresh or a new sign-in; only "hidden" and "expanded" are remembered per browser.

Steps 3–8 follow **one** conditional sequence: the one you last picked in the **Tracking** menu, otherwise your most recently updated one. Another sequence never ticks these steps. Simple-list (classic) sequences are not tracked.

| Step | Done when | Button |
|---|---|---|
| 1 Connect your mailbox | Gmail, Outlook or Microsoft 365 is connected with read **and** send access (expired or failing connections are reported) | Connect / Manage mailbox → Integrations → Email |
| 2 Create a sequence | You own a conditional sequence | Create sequence (opens the New sequence dialog) |
| 3 Configure email steps | The workflow is valid, every email has a subject and message, no template prompts remain, and every `{{Variable}}` that can be empty has a fallback | Configure email steps (opens the builder) |
| 4 Add recipients | Draft: at least one chosen person would really be enrolled (invalid, duplicate, suppressed/unsubscribed and already-in-another-sequence people are counted out and listed). Live: at least one person is enrolled | Add recipients (opens Recipients) |
| 5 Review sending settings | You pressed **Confirm settings** in Settings while the mailbox, timezone, days, hours, daily limit, gap and stop conditions were valid — and nothing changed since | Review settings (opens Settings) |
| 6 Preview and send yourself a test | Your mail provider **accepted** a test email (sent only to your sign-in address; acceptance is not delivery) | Preview and test (opens Preview) |
| 7 Activate the sequence | The sequence is live. Activation always asks for confirmation because it sends real email | Activate sequence (opens the confirmation) |
| 8 Monitor execution and replies | At least one email or task really ran **and** you opened Activity afterwards. A reply is not required | View activity (opens Activity) |

When all eight are done the card says **"You're ready! Sequence Studio setup is complete."** Hide it with ✕; bring it back with **Show setup guide** in the help center bar.

The **Help center** under it is collapsed by default and lists problems detected right now (mailbox disconnected or expired, missing permissions, scheduler off or delayed, invalid settings, recipients in review, an active sequence not sending, provider rate limits, missing personalization, suppressed recipients, replies that cannot be read, recent step failures) with the real error text and a button to the place that fixes it.

## 1. Start the application

```bash
npm run dev            # the CRM, http://localhost:3000
npm run cron:dispatch  # the scheduler, in a second terminal (see §2)
```

Sign in and open **Sequences** (`/app/sequences`).

## 2. Start the scheduler (required for anything to be sent)

Nothing in a sequence runs in the browser. Emails, waits, tasks and reply checks are done by the server when the scheduler calls two protected endpoints every minute:

| Endpoint | Does |
|---|---|
| `POST /api/sequences/dispatch` | Sends due emails, advances waits and conditions, creates tasks, checks replies, bounces and meetings, and watches finished recipients for late replies (two weeks) |
| `POST /api/automations/dispatch` | Runs Automation rules, including the ones triggered by sequences (“prospect replied”, “meeting booked”, “sequence completed”) and the “enroll in / remove from sequence” actions |

Both need the header `Authorization: Bearer $CRON_SECRET`.

**Locally:** `npm run cron:dispatch` calls both every minute while it runs (`-- --once` for one tick, `-- --sequences-only` or `-- --automations-only` to narrow it, `-- --notifications` to add notification delivery). Leave it running in its own terminal. Stopping it stops sending, and nothing is lost: due work resumes on the next tick.

The dashboard banner shows the scheduler's health: the last successful run, the last error, and how many steps are overdue.

**In production:** run the same two calls every minute from something that is always on. Any of these works:

- A small always-on process running `node scripts/cron-dispatch.mjs` with `DISPATCH_BASE_URL=https://your-app` and `CRON_SECRET` set. Run it under a process manager (systemd, pm2, a container with a restart policy).
- Your host's cron feature (for example Vercel Cron, whose 1-minute schedules need a paid plan) pointed at both endpoints with the bearer header.
- Supabase `pg_cron` + `pg_net` calling both URLs every minute. This adds a database extension and job, so it needs the database owner's approval.

Running two schedulers at once is safe: every recipient and every step is claimed atomically, so an email is never sent twice. It just wastes calls. A job host that only offers 5-minute or longer intervals is too coarse for "send within business hours" pacing.

## 3. Required environment variables

| Variable | Needed for |
|---|---|
| `SEQUENCES_ENABLED="true"` | Any scheduled sending. When it is off, the dashboard says so and nothing is sent. |
| `CRON_SECRET` | Authenticating the scheduler. Use a long random value and keep it secret. |
| `APP_URL` | OAuth redirects and unsubscribe links (for example `http://localhost:3000`). |
| `SEQUENCE_UNSUBSCRIBE_SECRET` (≥ 32 chars) | Signed one-click unsubscribe links. Without it, emails carry "reply to stop" text instead. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Connecting Gmail. |
| `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` | Connecting Outlook / Microsoft 365. |
| `ANTHROPIC_API_KEY` (optional) | "Generate with AI". Without it, the option explains that it is not configured. Each draft is a paid API call. |

## 4. Connect Gmail or Outlook

Open **Integrations → Email** (the guide on the Sequences dashboard links there) and connect one mailbox with **both read and send access**. Read access detects replies, out-of-office messages and bounces. Send access sends the emails.

- Gmail: [google-integrations-setup.md](google-integrations-setup.md) (Google Cloud OAuth client, redirect `…/api/integrations/gmail/callback`).
- Outlook / Microsoft 365: [outlook-integration-setup.md](outlook-integration-setup.md) (Entra app, redirect `…/api/integrations/calendar/callback/microsoft`, `Mail.Read` + `Mail.Send`).

A sequence is pinned to the mailbox it was activated with. If that mailbox disconnects, loses access or changes, the sequence **pauses itself** and notifies you, and nothing is sent. Reconnect, then **Resume**.

## 5. Create a sequence

**New sequence** offers:

- **Start from scratch**: a blank flow.
- **Template**: ready-made flows: Cold email outreach, New lead follow-up, Event exhibitor outreach, Pre-event meeting booking, Post-event follow-up, Product introduction, Customer re-engagement. Event templates ask for the event next. Templates contain bracketed prompts such as `[your value in one line]`; activation is refused until you replace them, so a prompt is never mailed.
- **Event-based**: pick an upcoming event and set touches relative to its date (for example 14 days before, 1 day after).
- **Generate with AI**: Claude drafts the flow from your brief. You review every email before anything is sent.
- **Simple email list (classic)**: the original linear editor, still supported. You can convert a classic sequence to a conditional one later.

Every option creates a **draft**. Nothing is sent until you activate.

## 6. Build the flow and configure emails

The **Builder** is a canvas. Drag steps from the left palette, connect them, and click a step to edit it on the right. **Tidy up** arranges the flow. Zoom, fit view and the minimap are bottom right. Steps you can use:

- **Automatic email**, **Manual email task**, **Phone call task**, **LinkedIn task**, **Meeting scheduling task**, **Follow-up task**, **Internal notification**
- **Wait** (minutes, hours or days, or relative to the event date), **If / else** (replied, out-of-office, bounced, meeting booked, last task outcome, lead status, score and fields), **End sequence**
- "Clicked a link" is shown disabled: click tracking is not implemented.

The builder refuses flows that cannot run (disconnected steps, missing branches, loops, empty emails) and lists the problems.

**Writing emails.** The body supports `**bold**`, `*italic*`, `[link text](https://…)` and `- ` bullets. Personalise with variables such as `{{FirstName}}`, `{{LastName}}`, `{{CompanyName}}`, `{{JobTitle}}`, `{{Industry}}`, `{{EventName}}`, `{{EventDate}}`, `{{SenderName}}` and `{{MeetingLink}}`, and set a **fallback** for each in case the value is empty. If a value is missing and there is no fallback, that person's email is **not sent** and goes to *Needs review*. An **A/B variant** splits recipients deterministically, and Analytics compares the two.

**Preview** shows exactly what a chosen lead or contact (or a sample person) receives, including your **unsaved** edits, and flags missing variables. "Path through the flow" simulates which branches a person takes for outcomes you choose. **Send test to myself** sends that email only to your own sign-in address, marked `[Test]`.

**Settings** (toolbar): mailbox, sender name, reply-to, timezone, sending days and hours, daily limit (shared by all your sequences on that mailbox), minimum gap between emails, and what stops a person: reply, out-of-office, meeting booked, lead status, bounce (stop, or stop and suppress).

## 7. Activate and add recipients

**Activate** publishes version 1 and enrolls anyone chosen on the draft. Later edits are saved as a draft and go live when you **Publish changes**. People already in the sequence keep the version they started on.

**Recipients** → **Add people**: CRM leads, saved company contacts, event exhibitors and their contacts, or a CSV (up to 500 rows). Invalid emails, duplicates, people already enrolled, suppressed or unsubscribed addresses, and (if the sequence is exclusive) people active in another sequence are skipped, and each skip is reported with its reason. Automation rules can also enroll or remove leads.

## 8. Monitor

- **Dashboard**: totals, scheduler health, and the sequence list (search, status filter, sort, pause/resume, duplicate, archive, delete).
- **Recipients**: each person's status, current step, next scheduled time and full step history; bulk pause, resume and stop.
- **Activity**: every step that ran.
- **Analytics** (date range): funnel, per-step results, A/B comparison and replies per day.

What the numbers mean:

- **Emails sent** means *accepted by the provider*. Delivery is never claimed, because Gmail and Outlook do not confirm it.
- **Bounces** are only those whose non-delivery report reached the sending mailbox.
- **Reply rate** counts replies from the same address. Sentiment (positive or negative) is not classified.

**What stops a person.** Before **every** outreach step the server re-checks:

- suppression list and unsubscribes
- a booked meeting
- a bounce
- a reply or out-of-office (per your settings)
- the lead's status
- whether the sequence or the person is paused or stopped
- whether the mailbox is still connected

A reply that arrives after the last email is still recorded, for up to two weeks.

## 9. Troubleshooting

The dashboard's **Help center** highlights the problems it can detect right now, with the actual error and a button to the right place.

| Symptom | Fix |
|---|---|
| Banner: "Scheduled sending is off" | Set `SEQUENCES_ENABLED="true"` and `CRON_SECRET`, then restart the app. |
| Banner: scheduler "not run yet" or "delayed" | Start `npm run cron:dispatch` (locally) or your production scheduler (§2). Check that its `CRON_SECRET` matches. |
| Sequence paused with a mailbox reason | Reconnect the mailbox with read and send access in Integrations, then Resume. |
| Person in **Needs review** | Open their history. "Send result is uncertain" means check your Sent folder; it is never resent automatically. Then **Skip** the step, **Retry**, or **Stop** the person. |
| Active, but nothing goes out | Sending days and hours (in the sequence's timezone), the daily limit, the minimum gap, or nobody enrolled yet. |
| A reply was missed | It came from a different address, or the mailbox lacks read access. |
| "Generate with AI" unavailable | `ANTHROPIC_API_KEY` is not set on the server. |
| Unsubscribe link missing | Set `APP_URL` and a `SEQUENCE_UNSUBSCRIBE_SECRET` of at least 32 characters. |
