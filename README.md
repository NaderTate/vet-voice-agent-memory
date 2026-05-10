# Vet Voice Agent with Memory

> Backend for the YT video: *"She didn't tell it her name."* AI receptionist for Brookside Animal Hospital that recognizes callers by phone number and greets them with their pet's context — before they say a word.

```
vet-voice-agent-memory/
├── backend/                 # Express + TypeScript API server
│   ├── src/
│   │   ├── index.ts         # Express app entry
│   │   ├── db.ts            # Neon connection
│   │   ├── lookup.ts        # Caller-by-phone lookup
│   │   ├── assistant.ts     # Builds the personalized Vapi assistant config
│   │   └── routes/vapi.ts   # POST /api/vapi/assistant-request webhook
│   ├── scripts/db-setup.ts  # Runs schema + seed against Neon
│   ├── package.json
│   ├── tsconfig.json
│   └── .env                 # DATABASE_URL (already filled in)
├── db/
│   ├── schema.sql           # Tables: customers, pets, medications, vaccinations, visits, appointments
│   └── seed.sql             # 4 demo customers, 5 pets, rich context
└── docs/
    ├── vapi-config.md       # How to wire your Vapi number to this backend (with ngrok)
    └── demo-script.md       # Scenario script for filming the 3 demo calls
```

No frontend yet. If you want a Vite + React admin UI to view/edit the data on camera, ask Garvis to scaffold one.

## Prerequisites

- **Bun** ≥ 1.3 — install via https://bun.sh (`curl -fsSL https://bun.sh/install | bash` or PowerShell variant on Windows)
- **ngrok** — already on your PATH
- **Postgres connection string** — Neon free-tier URL in `backend/.env`

## Quick start

### 1. Install + DB setup (one-time)

```sh
cd backend
bun install
bun run db:setup     # drops + recreates tables, seeds 4 customers / 5 pets
```

`.env` already has the Neon `DATABASE_URL` baked in. Bun auto-loads it — no `dotenv` needed. If you want a different DB, edit `backend/.env`.

### 2. Run the backend

```sh
cd backend
bun run dev          # bun --watch — hot-reload on save, no build step
```

You'll see:

```
[backend] listening on http://localhost:3000
[backend] expose with ngrok: ngrok http 3000
```

Test it:

```sh
curl http://localhost:3000/
# {"service":"Brookside Vet — Voice Agent Demo","endpoints":{...}}
```

### 3. Expose via ngrok

In a second terminal:

```sh
ngrok http 3000
```

Copy the `https://...ngrok-free.app` URL. **Important:** free-tier URLs change on every restart — re-paste into Vapi each time.

### 4. Wire Vapi → your backend

Full step-by-step in `docs/vapi-config.md`. The short version:

1. Vapi dashboard → Phone Numbers → buy a number ($2/mo)
2. Click the number → find **"Assistant Request URL"** field
3. Paste: `https://YOUR-NGROK-URL.ngrok-free.app/api/vapi/assistant-request`
4. Save

No static assistant needed. The backend builds a fresh personalized assistant per inbound call.

### 5. Make a test call

Use Vapi's web call simulator with one of the seed phone numbers as "From":

| Phone           | Caller         | Why this persona |
|---|---|---|
| **+15551001001**| Sarah Chen     | **Cold open clip — recent visit + active meds + vaccine due** |
| +15551002002    | Marcus Johnson | Multi-pet — agent picks between Whiskers and Mochi |
| +15551003003    | Linda Rodriguez| Senior dog with chronic meds — depth-of-memory beat |
| +15551004004    | Ahmed Hassan   | Rabbit (less common species — adds variety) |
| _any other_     | unknown        | Graceful fallback — "who am I speaking with?" |

Watch the backend logs:

```
[vapi] inbound +15551001001 → MATCH Sarah Chen (1 pet) (213ms)
```

That's the lookup happening *before* Vapi connects the call. The `firstMessage` is built from this lookup and is the first thing the caller hears.

## How the magic works

```
[Caller dials Vapi number]
        ↓
[Vapi POSTs to ngrok → /api/vapi/assistant-request]
        ↓
[Backend extracts caller's phone from message.customer.number]
        ↓
[Backend queries Neon: customers + pets + meds + vaccinations + recent visits]
        ↓
[Backend builds personalized assistant: firstMessage, system prompt, voice]
        ↓
[Backend returns { assistant: {...} }]
        ↓
[Vapi connects the call — agent's first words: "Hi Sarah, is this about Bailey?"]
```

Total time from dial to first word: ~1.5–2 seconds (Vapi telephony hop + your lookup + LLM warm-up). The lookup itself is sub-300ms with Neon in `us-east-1`.

## Stack

- **Runtime + package manager:** Bun 1.3 (runs TypeScript natively, auto-loads `.env`, no `tsx`/`dotenv` needed)
- **Server:** Express 4 (boring on purpose — easy to extend with middleware later)
- **Dev:** `bun --watch src/index.ts` — hot-reload on save, no build step
- **DB:** Postgres on Neon (serverless, free tier, connection string in `.env`)
- **DB driver:** `@neondatabase/serverless` (`Pool` for raw multi-statement SQL setup, `neon()` tagged template for app queries)
- **Voice:** Vapi (Deepgram Nova-3 STT + GPT-4o-mini LLM + Vapi Elliot TTS — ~$0.09/min)

## Cost per call (with the recommended stack)

| Component | $/min |
|---|---|
| Deepgram Nova-3 transcription | $0.01 |
| GPT-4o-mini | ~$0.015 |
| Vapi Elliot voice | $0.02 |
| Vapi platform fee | ~$0.05 |
| **Total** | **~$0.09** |

A 5-min test call ≈ **$0.45**. Top up Vapi to $30+ before filming day.

## What's NOT in v1

- No appointment booking tool (agent says "let me check the calendar" but doesn't write anything back)
- No human-transfer (agent says "let me get Dr. Patel" but doesn't transfer)
- No frontend admin UI (data lives in Postgres only)
- No call-end webhook handling (you can add it at `POST /api/vapi/events` — route is stubbed and logs incoming events)

These are deliberate. The video is about the **memory feature**, not a full receptionist replacement. Adding tools/transfers would dilute the focus and bloat the runtime past the 12-13 min sweet spot.

## Filming

See `docs/demo-script.md` for:
- The exact "Hi Sarah, is this about Bailey?" cold-open script
- Three full call scenarios (Sarah, Marcus, Linda) + the unknown-caller fallback
- A 12-13 min recommended video structure
- Pre-shoot practice checklist
