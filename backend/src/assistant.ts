import type { CallerContext } from './lookup.js';
import { buildAllToolDefinitions } from './tools/index.js';
import {
  buildKnownCallerFirstMessage,
  buildKnownCallerSystemPrompt,
  buildUnknownCallerSystemPrompt,
  UNKNOWN_CALLER_FIRST_MESSAGE,
} from './prompts/index.js';

// ─── Vapi runtime config (voice / transcriber / model) ──────────────────────
//
// Voice: ElevenLabs Charlotte (warm, female). eleven_multilingual_v2 is the
// higher-fidelity model — it survives PSTN's 8 kHz downsample better than
// turbo or flash. Style 0.3 keeps consonants crisp on phone audio.

const VOICE = {
  provider: '11labs',
  voiceId: '6fZce9LFNG3iEITDfqZZ',
  model: 'eleven_multilingual_v2',
  stability: 0.5,
  similarityBoost: 0.8,
  style: 0.3,
  useSpeakerBoost: true,
  optimizeStreamingLatency: 1,
};

const TRANSCRIBER = { provider: 'deepgram', model: 'nova-3', language: 'en' };
const MODEL_PROVIDER = 'openai';
const MODEL_NAME = 'gpt-4o-mini';

function getPublicBaseUrl(): string {
  const url = process.env.PUBLIC_BASE_URL;
  if (!url) {
    throw new Error(
      'PUBLIC_BASE_URL not set. Vapi tools need a public URL — set it in .env to your ngrok URL.'
    );
  }
  return url.replace(/\/$/, '');
}

/**
 * Build the personalized Vapi assistant config returned from /assistant-request.
 * Two branches based on whether the caller's phone matched a customer record.
 * All prompt text lives in `./prompts/` — this file is pure orchestration.
 */
export function buildAssistant(context: CallerContext | null) {
  const publicBaseUrl = getPublicBaseUrl();

  if (!context) {
    return {
      name: 'Brookside Vet — new caller',
      firstMessage: UNKNOWN_CALLER_FIRST_MESSAGE,
      model: {
        provider: MODEL_PROVIDER,
        model: MODEL_NAME,
        messages: [{ role: 'system', content: buildUnknownCallerSystemPrompt() }],
        tools: buildAllToolDefinitions(publicBaseUrl, 'unknown'),
      },
      voice: VOICE,
      transcriber: TRANSCRIBER,
      maxDurationSeconds: 600,
    };
  }

  const firstName = context.customer.name.split(' ')[0];

  return {
    name: `Brookside Vet — ${firstName}`,
    firstMessage: buildKnownCallerFirstMessage(context),
    model: {
      provider: MODEL_PROVIDER,
      model: MODEL_NAME,
      messages: [{ role: 'system', content: buildKnownCallerSystemPrompt(context) }],
      tools: buildAllToolDefinitions(publicBaseUrl, 'known'),
    },
    voice: VOICE,
    transcriber: TRANSCRIBER,
    maxDurationSeconds: 600,
  };
}
