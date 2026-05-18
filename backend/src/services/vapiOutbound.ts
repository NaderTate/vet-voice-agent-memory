// Vapi outbound — places a call programmatically. The inbound flow returns
// a personalized assistant via /assistant-request webhook; outbound has no
// such webhook, so we build the assistant config inline and POST it.
//
// Voice / transcriber / model constants are shared with the inbound flow
// via ../config.ts so swapping providers is a one-line change.
//
// Docs: https://docs.vapi.ai/api-reference/calls/create
// Endpoint: POST https://api.vapi.ai/call

import {
  VOICE,
  TRANSCRIBER,
  MODEL_PROVIDER,
  MODEL_NAME,
  OUTBOUND_MAX_DURATION_SEC,
  requireEnv,
} from '../config.js';

const VAPI_API_BASE = 'https://api.vapi.ai';

// Outbound calls hit Vapi over the public internet, so we bound the request
// with an AbortController. BullMQ's default lockDuration is 30s; the worker
// overrides it to 120s, so this 60s ceiling sits comfortably inside the lock
// and gives us a fast-fail if Vapi is slow.
const VAPI_REQUEST_TIMEOUT_MS = 60_000;

export interface PlaceCallParams {
  toNumber: string;        // E.164
  firstMessage: string;    // what the agent says first
  systemPrompt: string;    // tells the agent its role + context
  metadata?: Record<string, unknown>;
}

export interface PlaceCallResult {
  callId: string;
  status: string;
  rawResponse: unknown;
}

export async function placeOutboundCall(
  params: PlaceCallParams
): Promise<PlaceCallResult> {
  const apiKey = requireEnv('VAPI_API_KEY');
  const phoneNumberId = requireEnv('VAPI_PHONE_NUMBER_ID');

  const body = {
    phoneNumberId,
    customer: { number: params.toNumber },
    assistant: {
      name: 'Brookside Vet vaccine reminder',
      firstMessage: params.firstMessage,
      firstMessageMode: 'assistant-speaks-first',
      voice: VOICE,
      transcriber: TRANSCRIBER,
      model: {
        provider: MODEL_PROVIDER,
        model: MODEL_NAME,
        messages: [{ role: 'system', content: params.systemPrompt }],
      },
      maxDurationSeconds: OUTBOUND_MAX_DURATION_SEC,
    },
    metadata: params.metadata,
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), VAPI_REQUEST_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(`${VAPI_API_BASE}/call`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  const json: any = await res.json().catch(() => ({}));

  if (!res.ok) {
    const detail = json?.message ?? JSON.stringify(json).slice(0, 300);
    throw new Error(`[vapi-outbound] ${res.status} ${res.statusText}: ${detail}`);
  }

  const callId = json?.id;
  if (typeof callId !== 'string' || callId.length === 0) {
    throw new Error(
      `[vapi-outbound] Vapi response missing string id: ${JSON.stringify(json).slice(0, 300)}`
    );
  }

  const status = typeof json?.status === 'string' ? json.status : 'unknown';
  return { callId, status, rawResponse: json };
}

// Vapi end-of-call reasons that indicate a human actually engaged with the
// call. Anything NOT in this set is treated as no-answer and triggers the
// retry / SMS fallback. Failing closed is the safer default for a reminder
// pipeline: better to retry once unnecessarily than to silently skip a
// customer whose endedReason we don't recognize.
const ANSWERED_REASONS = new Set([
  'customer-ended-call',
  'assistant-ended-call',
  'assistant-said-end-call-phrase',
  'assistant-forwarded-call',
]);

export function wasCallAnswered(reason: string | null | undefined): boolean {
  if (!reason) return false;
  return ANSWERED_REASONS.has(reason);
}
