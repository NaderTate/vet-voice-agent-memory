# Vet Voice Agent with Memory

> AI receptionist for a fictional vet clinic (Brookside Animal Hospital) that recognizes callers by phone number and greets them with their pet's context — before they say a word. Companion repo for the YT video *"She didn't tell it her name."*

When the phone rings, the backend looks up the caller in Postgres, builds a personalized Vapi assistant config on the fly (first message + system prompt + tool set), and hands it back to Vapi before the call connects. The agent can also **book, reschedule, and cancel appointments**, and **register brand-new callers** — all via Vapi tool calls that hit this same backend.

```
vet-voice-agent-memory/
├── backend/
│   ├── src/
│   │   ├── index.ts             # Express entry
│   │   ├── db.ts                # Prisma + Neon adapter
│   │   ├── lookup.ts            # Caller-by-phone lookup → CallerContext
│   │   ├── assistant.ts         # Builds the per-call Vapi assistant config
│   │   ├── config.ts            # Voice / transcriber / model constants
│   │   ├── routes/vapi.ts       # /assistant-request, /tool-call, /events
│   │   ├── prompts/             # System prompts + first-message templates
│   │   └── tools/               # book / reschedule / cancel / register
│   ├── scripts/db-setup.ts      # Resets schema + reseeds the demo data
│   ├── prisma/schema.prisma
│   └── .env.example
└── db/
    ├── schema.sql               # customers, pets, medications, vaccinations, visits, appointments
    └── seed.sql                 # 4 demo callers + 5 pets with rich context
```

## Prerequisites

- **[Bun](https://bun.sh)** ≥ 1.3 — runs TypeScript natively, auto-loads `.env`, no build step
- **[ngrok](https://ngrok.com/download)** — to expose your local server so Vapi can reach it
- **A Postgres database** — easiest path is a free [Neon](https://neon.tech) project (the connection string goes in `.env`)
- **A [Vapi](https://vapi.ai) account with a phone number** — ~$2/mo for the number, plus per-minute call cost

## Setup

### 1. Clone + configure env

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

- `DATABASE_URL` — paste from Neon (or any Postgres provider)
- `PUBLIC_BASE_URL` — your ngrok HTTPS URL; Vapi posts tool calls back to `${PUBLIC_BASE_URL}/api/vapi/tool-call`. **Update this every time ngrok restarts** (free-tier URLs are not stable)

### 2. Install + seed the DB

```sh
bun install
bun run db:setup     # drops + recreates tables, seeds 4 customers / 5 pets
```

### 3. Run the backend

```sh
bun run dev          # bun --watch — hot-reload on save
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
# {"service":"Brookside Vet — Voice Agent Demo","endpoints":{...}}
```

### 4. Expose via ngrok

In a second terminal:

```sh
ngrok http 3000
```

Copy the `https://...ngrok-free.app` URL into `PUBLIC_BASE_URL` in `.env`. Bun's `--watch` will pick up the change automatically.

### 5. Wire Vapi → your backend

In the Vapi dashboard:

1. **Phone Numbers → buy a number**
2. Open the number's settings → find **"Assistant Request URL"**
3. Paste: `https://YOUR-NGROK-URL.ngrok-free.app/api/vapi/assistant-request`
4. Save

You don't create a static assistant in the Vapi UI — the backend returns a fresh personalized assistant config per inbound call (different first message, system prompt, and tools depending on whether the caller is known).

### 6. Make a test call

Use Vapi's web call simulator with one of the seed phone numbers as the "From" number:

| Phone           | Caller         | What's interesting |
|---|---|---|
| **+15551001001**| Sarah Chen     | **Recent visit + active meds + vaccine due** — the headline demo |
| +15551002002    | Marcus Johnson | Multi-pet — agent picks between Whiskers and Mochi |
| +15551003003    | Linda Rodriguez| Senior dog with chronic meds |
| +15551004004    | Ahmed Hassan   | Rabbit — less common species |
| _any other_     | unknown        | Graceful fallback — "who am I speaking with?" + offers to register |

Watch the backend logs:

```
[vapi] inbound +15551001001 → MATCH Sarah Chen (1 pet) (213ms)
```

That's the lookup happening *before* Vapi connects the call. The `firstMessage` is built from this lookup and is the first thing the caller hears.

## How it works

```
[Caller dials Vapi number]
        ↓
[Vapi POSTs to ngrok → /api/vapi/assistant-request]
        ↓
[Backend extracts caller's phone from message.customer.number]
        ↓
[Backend queries Postgres: customers + pets + meds + vaccinations + recent visits + upcoming appointments]
        ↓
[Backend builds personalized assistant: firstMessage, system prompt, tool set]
        ↓
[Backend returns { assistant: {...} } to Vapi]
        ↓
[Vapi connects the call — agent's first words: "Hi Sarah, is this about Bailey?"]
        ↓
[During the call: agent invokes tools → Vapi POSTs to /api/vapi/tool-call → backend writes to DB → returns natural-language result]
```

Total time from dial to first word is ~1.5–2 seconds (Vapi telephony hop + DB lookup + LLM warm-up). The lookup itself is sub-300ms with Neon in `us-east-1`.

## Tools the agent can call

All four tools live in `backend/src/tools/` and are auto-registered via `tools/index.ts`. Each is gated by **audience** (`known` or `unknown` caller) so the agent never sees tools that don't apply to the current call.

| Tool                      | Audience  | What it does |
|---|---|---|
| `book_appointment`        | known     | Schedules a new visit. Validates clinic hours, suggests alternates if the slot is taken. Can inline-register a new pet on an existing account (e.g., "I just got a puppy"). |
| `reschedule_appointment`  | known     | Moves an existing appointment by confirmation ID. |
| `cancel_appointment`      | known     | Cancels an existing appointment by confirmation ID. |
| `register_new_customer`   | unknown   | First-time caller flow — creates a customer row + their first pet. |

## Stack

- **Runtime:** Bun 1.3 (TypeScript native, `.env` auto-loaded, no `tsx`/`dotenv` needed)
- **Server:** Express 4
- **Dev loop:** `bun --watch src/index.ts` — hot-reload, no build step
- **DB:** Postgres via Prisma 7 + `@prisma/adapter-neon` (works on any Postgres, optimized for Neon)
- **Voice stack (configurable in `src/config.ts`):**
  - **STT:** Deepgram Nova-3
  - **LLM:** OpenAI `gpt-4o-mini`
  - **TTS:** ElevenLabs (Charlotte voice, `eleven_multilingual_v2`)

Switching any of these is a one-line change in `src/config.ts` — Vapi handles the provider plumbing.

## Customizing the demo

- **Different clinic / persona** — edit the prompt templates in `backend/src/prompts/`
- **Different voice** — change `VOICE` in `backend/src/config.ts` (any Vapi-supported provider works)
- **Different seed data** — edit `db/seed.sql`, then `bun run db:setup`
- **Add a tool** — drop a new file in `backend/src/tools/` exporting `NAME`, `AUDIENCES`, `definition()`, and `handler()`, then add it to the `toolList` in `tools/index.ts`. The dispatcher routes by name automatically.

## Approximate cost per call

With the default stack (Deepgram Nova-3 + GPT-4o-mini + ElevenLabs):

| Component                  | $/min    |
|---|---|
| Deepgram Nova-3 STT        | ~$0.01   |
| GPT-4o-mini                | ~$0.015  |
| ElevenLabs TTS             | ~$0.10   |
| Vapi platform fee          | ~$0.05   |
| **Total**                  | **~$0.18** |

Swap ElevenLabs for Vapi's built-in voices (`Elliot`, `Cole`) to cut TTS to ~$0.02/min if cost matters more than voice quality.

## License

MIT — do whatever you want with it. Attribution appreciated but not required.
