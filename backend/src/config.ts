// Shared assistant + clinic config. Loaded by both the inbound flow
// (src/assistant.ts) and the outbound reminder flow (src/services/vapiOutbound.ts).

// ─── Clinic identity ────────────────────────────────────────────────
// Single source of truth. Prompts and SMS body read from here.

export const CLINIC_NAME = 'Brookside Animal Hospital';
export const CLINIC_PHONE_DISPLAY = '(555) 123-4567';

// ─── Voice stack ────────────────────────────────────────────────────
// ElevenLabs Charlotte (warm, female). eleven_multilingual_v2 is the
// higher-fidelity model — it survives PSTN's 8 kHz downsample better than
// turbo or flash. Style 0.3 keeps consonants crisp on phone audio.

export const VOICE = {
  provider: '11labs',
  voiceId: '6fZce9LFNG3iEITDfqZZ',
  model: 'eleven_multilingual_v2',
  stability: 0.5,
  similarityBoost: 0.8,
  style: 0.3,
  useSpeakerBoost: true,
  optimizeStreamingLatency: 1,
};

export const TRANSCRIBER = { provider: 'deepgram', model: 'nova-3', language: 'en' };

export const MODEL_PROVIDER = 'openai';
export const MODEL_NAME = 'gpt-4o-mini';

// ─── Per-flow tuning ────────────────────────────────────────────────
// Inbound calls are open-ended (booking, urgent care, multi-pet) so we
// allow a longer ceiling. Outbound reminders are short and scripted.

export const INBOUND_MAX_DURATION_SEC = 600;
export const OUTBOUND_MAX_DURATION_SEC = 180;

// ─── Helpers ────────────────────────────────────────────────────────

export function requireEnv(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`[config] ${key} is required but not set in .env`);
  return v;
}

export function firstName(fullName: string): string {
  return fullName.split(' ')[0] || fullName;
}

export function isoDate(d: Date | null | undefined): string {
  if (!d) return '';
  return d.toISOString().slice(0, 10);
}
