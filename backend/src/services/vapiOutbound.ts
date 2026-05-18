// Vapi outbound — places a call programmatically. The inbound flow returns
// a personalized assistant via /assistant-request webhook; outbound has no
// such webhook, so we build the assistant config inline and POST it.
//
// Docs: https://docs.vapi.ai/api-reference/calls/create
// Endpoint: POST https://api.vapi.ai/call

const VAPI_API_BASE = 'https://api.vapi.ai';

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
  const apiKey = process.env.VAPI_API_KEY;
  const phoneNumberId = process.env.VAPI_PHONE_NUMBER_ID;

  if (!apiKey || !phoneNumberId) {
    throw new Error(
      '[vapi-outbound] VAPI_API_KEY and VAPI_PHONE_NUMBER_ID must be set in .env'
    );
  }

  const body = {
    phoneNumberId,
    customer: { number: params.toNumber },
    assistant: {
      name: 'Brookside Vet — vaccine reminder',
      firstMessage: params.firstMessage,
      firstMessageMode: 'assistant-speaks-first',
      voice: {
        provider: '11labs',
        voiceId: '6fZce9LFNG3iEITDfqZZ',
        model: 'eleven_multilingual_v2',
        stability: 0.5,
        similarityBoost: 0.8,
        style: 0.3,
        useSpeakerBoost: true,
        optimizeStreamingLatency: 1,
      },
      transcriber: { provider: 'deepgram', model: 'nova-3', language: 'en' },
      model: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        messages: [{ role: 'system', content: params.systemPrompt }],
      },
      maxDurationSeconds: 180,
    },
    metadata: params.metadata,
  };

  const res = await fetch(`${VAPI_API_BASE}/call`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const json: any = await res.json().catch(() => ({}));

  if (!res.ok) {
    const detail = json?.message ?? JSON.stringify(json).slice(0, 300);
    throw new Error(`[vapi-outbound] ${res.status} ${res.statusText}: ${detail}`);
  }

  const callId: string | undefined = json?.id;
  if (!callId) {
    throw new Error(
      `[vapi-outbound] Vapi response missing id: ${JSON.stringify(json).slice(0, 300)}`
    );
  }

  return { callId, status: json?.status ?? 'unknown', rawResponse: json };
}

// Vapi end-of-call statuses that mean "the customer didn't pick up".
// Pulled from Vapi's endedReason enum.
const NO_ANSWER_REASONS = new Set([
  'customer-did-not-answer',
  'customer-busy',
  'twilio-failed-to-connect-call',
  'voicemail',
  'silence-timed-out',
  'customer-ended-call-no-greeting',
]);

export function isNoAnswerEndedReason(reason: string | null | undefined): boolean {
  if (!reason) return false;
  return NO_ANSWER_REASONS.has(reason);
}
