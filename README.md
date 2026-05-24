# Vet Voice Agent with Memory

AI receptionist for a fictional vet clinic (Brookside Animal Hospital). When a known caller dials in, the agent greets them by name and references their pet's recent visits, active meds, and upcoming vaccinations, before they say a word. Companion repo for the YT video *"She didn't tell it her name."*

When the phone rings, the backend looks up the caller in Postgres, builds a personalized Vapi assistant config on the fly (first message, system prompt, tool set), and hands it back to Vapi before the call connects. The agent can also book, reschedule, and cancel appointments, and register brand-new callers, via Vapi tool calls that hit this same backend.

```
vet-voice-agent-memory/
├── backend/
│   ├── src/
│   │   ├── index.ts             # Express entry
│   │   ├── db.ts                # Prisma + Neon adapter
│   │   ├── lookup.ts            # Caller-by-phone lookup -> CallerContext
│   │   ├── assistant.ts         # Builds the per-call Vapi assistant config
│   │   ├── config.ts            # Voice / transcriber / model constants
│   │   ├── routes/vapi.ts       # /assistant-request, /tool-call, /events
│   │   ├── prompts/             # System prompts + first-message templates
│   │   └── tools/               # book / reschedule / cancel / register
│   ├── scripts/db-setup.ts      # Resets schema and reseeds the demo data
│   ├── prisma/schema.prisma
│   └── .env.example
└── db/
    ├── schema.sql               # customers, pets, medications, vaccinations, visits, appointments
    └── seed.sql                 # 4 demo callers + 5 pets with rich context
```

## Prerequisites

- [Bun](https://bun.sh) >= 1.3. Runs TypeScript natively, auto-loads `.env`, no build step.
- [ngrok](https://ngrok.com/download), to expose your local server so Vapi can reach it.
- A Postgres database. Easiest path is a free [Neon](https://neon.tech) project. The connection string goes in `.env`.
- A [Vapi](https://vapi.ai) account with a phone number (~$2/mo for the number, plus per-minute call cost).

## Setup

### 1. Clone and configure env

```sh
git clone https://github.com/NaderTate/vet-voice-agent-memory.git
cd vet-voice-agent-memory/backend
cp .env.example .env
```

Edit `backend/.env`:

```
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DB?sslmode=require
PORT=3000
PUBLIC_BASE_URL=https://your-ngrok-subdomain.ngrok-free.app
```

- `DATABASE_URL`: paste from Neon (or any Postgres provider).
- `PUBLIC_BASE_URL`: your ngrok HTTPS URL. Vapi posts tool calls back to `${PUBLIC_BASE_URL}/api/vapi/tool-call`. Update this every time ngrok restarts (free-tier URLs are not stable).

### 2. Install and seed the DB

```sh
bun install
bun run db:setup     # drops + recreates tables, seeds 4 customers / 5 pets
```

### 3. Run the backend

```sh
bun run dev          # bun --watch, hot-reload on save
```

You should see:

```
[backend] listening on http://localhost:3000
[backend] expose with ngrok: ngrok http 3000
[vapi] tools registered: book_appointment, reschedule_appointment, cancel_appointment, register_new_customer
```

Quick smoke test:

```sh
curl http://localhost:3000/
# {"service":"Brookside Vet Voice Agent Demo","endpoints":{...}}
```

### 4. Expose via ngrok

In a second terminal:

```sh
ngrok http 3000
```

Copy the `https://...ngrok-free.app` URL into `PUBLIC_BASE_URL` in `.env`. Bun's `--watch` will pick up the change automatically.

### 5. Wire Vapi to your backend

In the Vapi dashboard:

1. Phone Numbers, buy a number.
2. Open the number's settings, find the "Assistant Request URL" field.
3. Paste: `https://YOUR-NGROK-URL.ngrok-free.app/api/vapi/assistant-request`
4. Save.

You don't create a static assistant in the Vapi UI. The backend returns a fresh personalized assistant config per inbound call (different first message, system prompt, and tools depending on whether the caller is known).

### 6. Make a test call

Use Vapi's web call simulator with one of the seed phone numbers as the "From" number:

| Phone           | Caller         | What's interesting |
|---|---|---|
| +15551001001    | Sarah Chen     | Recent visit, active meds, vaccine due. The headline demo. |
| +15551002002    | Marcus Johnson | Multi-pet. Agent picks between Whiskers and Mochi. |
| +15551003003    | Linda Rodriguez| Senior dog with chronic meds. |
| +15551004004    | Ahmed Hassan   | Rabbit (less common species). |
| any other       | unknown        | Fallback flow: "who am I speaking with?" then offers to register. |

Watch the backend logs:

```
[vapi] inbound +15551001001 -> MATCH Sarah Chen (1 pet) (213ms)
```

That's the lookup happening before Vapi connects the call. The `firstMessage` is built from this lookup and is the first thing the caller hears.

## How it works

```
[Caller dials Vapi number]
        v
[Vapi POSTs to ngrok -> /api/vapi/assistant-request]
        v
[Backend extracts caller's phone from message.customer.number]
        v
[Backend queries Postgres: customers + pets + meds + vaccinations + recent visits + upcoming appointments]
        v
[Backend builds personalized assistant: firstMessage, system prompt, tool set]
        v
[Backend returns { assistant: {...} } to Vapi]
        v
[Vapi connects the call. Agent's first words: "Hi Sarah, is this about Bailey?"]
        v
[During the call, agent invokes tools -> Vapi POSTs to /api/vapi/tool-call -> backend writes to DB -> returns natural-language result]
```

Time from dial to first word is roughly 1.5 to 2 seconds (Vapi telephony hop, DB lookup, LLM warm-up). The DB lookup itself is under 300ms with Neon in `us-east-1`.

## Tools the agent can call

All four tools live in `backend/src/tools/` and are auto-registered via `tools/index.ts`. Each is gated by audience (`known` or `unknown` caller) so the agent never sees tools that don't apply to the current call.

| Tool                      | Audience  | What it does |
|---|---|---|
| `book_appointment`        | known     | Schedules a new visit. Validates clinic hours, suggests alternates if the slot is taken. Can inline-register a new pet on an existing account (e.g., "I just got a puppy"). |
| `reschedule_appointment`  | known     | Moves an existing appointment by confirmation ID. |
| `cancel_appointment`      | known     | Cancels an existing appointment by confirmation ID. |
| `register_new_customer`   | unknown   | First-time caller flow. Creates a customer row plus their first pet. |

## Stack

- Runtime: Bun 1.3 (TypeScript native, `.env` auto-loaded, no `tsx` or `dotenv` needed).
- Server: Express 4.
- Dev loop: `bun --watch src/index.ts`, hot-reload, no build step.
- DB: Postgres via Prisma 7 plus `@prisma/adapter-neon`. Works on any Postgres, optimized for Neon.
- Voice stack (configurable in `src/config.ts`):
  - STT: Deepgram Nova-3
  - LLM: OpenAI `gpt-4o-mini`
  - TTS: ElevenLabs (Charlotte voice, `eleven_multilingual_v2`)

Switching any of these is a one-line change in `src/config.ts`. Vapi handles the provider plumbing.

## Customizing the demo

- Different clinic or persona: edit the prompt templates in `backend/src/prompts/`.
- Different voice: change `VOICE` in `backend/src/config.ts` (any Vapi-supported provider works).
- Different seed data: edit `db/seed.sql`, then `bun run db:setup`.
- Add a tool: drop a new file in `backend/src/tools/` exporting `NAME`, `AUDIENCES`, `definition()`, and `handler()`. Add it to the `toolList` in `tools/index.ts`. The dispatcher routes by name automatically.

## Approximate cost per call

With the default stack (Deepgram Nova-3 + GPT-4o-mini + ElevenLabs):

| Component                  | $/min    |
|---|---|
| Deepgram Nova-3 STT        | ~$0.01   |
| GPT-4o-mini                | ~$0.015  |
| ElevenLabs TTS             | ~$0.10   |
| Vapi platform fee          | ~$0.05   |
| Total                      | ~$0.18   |

Swap ElevenLabs for Vapi's built-in voices (`Elliot`, `Cole`) to cut TTS to ~$0.02/min if cost matters more than voice quality.

## Part 2: outbound vaccine reminders

> Branch: `part-2/outbound-reminders` (not merged into `main`, which only contains the Part 1 inbound demo).

When a vaccination is due, the clinic doesn't wait for the owner to call. It calls them. This branch adds an outbound reminder pipeline:

1. **1 day before** `vaccinations.next_due`, the agent places an outbound call.
2. **If no answer**, it retries 1 hour later.
3. **If still no answer**, it sends an SMS fallback.

### Why BullMQ + Redis, not a polling cron

The naive design is `setInterval(scanDueAppointments, 60_000)` and you scan the DB every minute. It works for a demo, but it has problems: the worker doesn't know about jobs unless it polls, retries need state stored somewhere, and "in 1 hour" is awkward to express.

BullMQ + Redis handles all three for free:

- **Delayed jobs.** `queue.add('call-attempt-1', payload, { delay: msUntilFire })` and Redis holds the job until exactly that moment. No polling.
- **Retries-as-jobs.** The 1-hour wait between attempt 1 and attempt 2 is a job with `delay: 3_600_000`, scheduled by the end-of-call webhook when Vapi reports no-answer.
- **Persistence.** If the server restarts, Redis still has the delayed jobs. BullMQ also exposes `jobId` for dedup, so re-running the scanner can't double-enqueue.

### Architecture

```
[Server boots, then every REMINDER_SCAN_INTERVAL_MINUTES (default 5 min)]
  -> scanAndEnqueue() finds vaccinations with next_due in next 14 days
  -> for each, create reminder_jobs row + enqueue 'call-attempt-1'
       delay = (next_due - REMINDER_LEAD_HOURS) - now
       jobId = vacc-${vaccination_id}-call-1  (deterministic, dedup-safe)

[1 day before due, BullMQ wakes the job]
  -> worker pulls call-attempt-1
  -> POST https://api.vapi.ai/call  (Vapi outbound, with metadata.reminderJobId)
  -> store call_id, set status=call_1_placed

[Vapi calls our /api/vapi/events with end-of-call-report]
  -> handleVapiEndOfCallReport() reads endedReason
  -> if answered (a human picked up):
       set status=human_reached
  -> else (no answer / voicemail / unknown reason):
       conditional UPDATE: status=call_1_no_answer WHERE status=call_1_placed
       only if 1 row updated, enqueue 'call-attempt-2' with delay=RETRY_DELAY_MS

[RETRY_DELAY_MS later, BullMQ wakes call-attempt-2]
  -> worker status-guard: skip if status != call_1_no_answer
  -> same flow, status=call_2_placed

[Vapi end-of-call-report again]
  -> if answered: status=human_reached
  -> else: status=call_2_no_answer; enqueue 'send-sms' (no delay)

[Worker pulls send-sms]
  -> Twilio messages.create({ to, from, body })
  -> set status=sms_sent, write last_sms_sid
```

`status=human_reached` only means "a human or voicemail engaged with the call." It does not confirm the customer agreed to book. A follow-up `record_reminder_outcome` tool for the agent to set explicit booked / declined outcomes is on the roadmap.

The classifier fails closed: any Vapi `endedReason` we don't explicitly recognize as answered is treated as no-answer. Better to retry once unnecessarily than silently skip a customer whose reason code we haven't seen before.

One BullMQ queue, three job types. The worker dispatches by `job.name`.

### Setup

```sh
# 1. Redis. On Windows we use Memurai (Redis-compatible). Default port 6379.
#    macOS: brew install redis && brew services start redis
#    Linux: docker compose up redis  (or your distro's package)

# 2. Add credentials to backend/.env (see .env.example for the full list):
#    REDIS_URL=redis://localhost:6379
#    TWILIO_ACCOUNT_SID=ACxxxxx...
#    TWILIO_AUTH_TOKEN=...
#    TWILIO_SMS_FROM=+15551234567
#    VAPI_API_KEY=...
#    VAPI_PHONE_NUMBER_ID=phn_...
#    RETRY_DELAY_MS=3600000   # 1h prod, drop to 15000 for filming
#    REMINDER_LEAD_HOURS=24   # 24h before next_due

# 3. Re-run db:setup once to create the new reminder_jobs table.
bun run db:setup

# 4. Run web server + worker in two terminals.
bun run dev      # terminal 1: Express + boot-time scan
bun run worker   # terminal 2: BullMQ worker

# 5. Update Vapi: the assistant-request webhook is the same. The end-of-call
#    webhook is also the same (POST /api/vapi/events). No new endpoints.
```

### Filming the full chain

Default `RETRY_DELAY_MS=3600000` (1 hour) is too long for a video. Override in `.env`:

```
RETRY_DELAY_MS=15000
```

Then run the seeder directly (not via `bun run`, since args after `--` don't forward reliably across runtimes):

```sh
# Seeds Sarah Chen / Bailey / Rabies to fire ~2 minutes from now.
# Worker should be running in another terminal.
bun scripts/seed-demo-reminder.ts                     # default 2 min
bun scripts/seed-demo-reminder.ts --minutes-out 1     # 1 min
bun scripts/seed-demo-reminder.ts --pet Mochi --vaccine FVRCP --minutes-out 1
```

The seeder writes the `reminder_jobs` row directly with `scheduled_for = now + minutesOut` and enqueues `call-attempt-1` with the matching delay, bypassing the scanner's lead-hours math so the fire time is exact. Watch the worker terminal for the call placement log.

### Files added in this branch

```
backend/
├── src/
│   ├── queue/
│   │   ├── connection.ts             # ioredis client
│   │   ├── reminderQueue.ts          # BullMQ queue + add helpers + deterministic jobIds
│   │   └── reminderWorker.ts         # consumer for all 3 job types
│   ├── scheduler/
│   │   └── scanAndEnqueue.ts         # find due vaccinations, create rows, enqueue
│   ├── reminders/
│   │   ├── messages.ts               # first-message + system-prompt + SMS copy
│   │   └── handleEndOfCallReport.ts  # webhook handler: decides retry vs SMS vs done
│   └── services/
│       ├── vapiOutbound.ts           # POST /call, no-answer endedReason classifier
│       └── twilio.ts                 # SMS sender (calls go through Vapi)
└── scripts/
    ├── run-worker.ts                 # bun run worker
    ├── scan-reminders.ts             # bun run scan
    └── seed-demo-reminder.ts         # bun run demo:seed-reminder
db/schema.sql                         # + reminder_jobs table
backend/prisma/schema.prisma          # + reminder_jobs model
```

## License

MIT. Do whatever you want with it. Attribution appreciated but not required.
