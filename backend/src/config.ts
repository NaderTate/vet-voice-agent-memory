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
