import type { CallerContext } from './lookup.js';
import { buildAllToolDefinitions } from './tools/index.js';
import {
  buildKnownCallerFirstMessage,
  buildKnownCallerSystemPrompt,
  buildUnknownCallerSystemPrompt,
  UNKNOWN_CALLER_FIRST_MESSAGE,
} from './prompts/index.js';
import { VOICE, TRANSCRIBER, MODEL_PROVIDER, MODEL_NAME } from './config.js';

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
const SHARED = {
  voice: VOICE,
  transcriber: TRANSCRIBER,
  maxDurationSeconds: 600,
  model: {
    provider: MODEL_PROVIDER,
    model: MODEL_NAME,
  },
};

export function buildAssistant(context: CallerContext | null) {
  const publicBaseUrl = getPublicBaseUrl();

  if (!context) {
    return {
      ...SHARED,
      name: 'Brookside Vet — new caller',
      firstMessage: UNKNOWN_CALLER_FIRST_MESSAGE,
      model: {
        ...SHARED.model,
        messages: [{ role: 'system', content: buildUnknownCallerSystemPrompt() }],
        tools: buildAllToolDefinitions(publicBaseUrl, 'unknown'),
      },
    };
  }

  const firstName = context.customer.name.split(' ')[0];

  return {
    ...SHARED,
    name: `Brookside Vet — ${firstName}`,
    firstMessage: buildKnownCallerFirstMessage(context),
    model: {
      ...SHARED.model,
      messages: [{ role: 'system', content: buildKnownCallerSystemPrompt(context) }],
      tools: buildAllToolDefinitions(publicBaseUrl, 'known'),
    },
  };
}
