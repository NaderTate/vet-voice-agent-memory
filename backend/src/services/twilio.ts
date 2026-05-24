// Thin wrapper around the Twilio Node SDK. Lazy-instantiated so the module
// can be imported without env vars (useful for type-checking and tests).

import Twilio from 'twilio';
import { requireEnv } from '../config.js';

// Cached client — built on first use, reused thereafter.
let _client: ReturnType<typeof Twilio> | null = null;

function getClient() {
  if (_client) return _client;
  _client = Twilio(requireEnv('TWILIO_ACCOUNT_SID'), requireEnv('TWILIO_AUTH_TOKEN'));
  return _client;
}

// Send a single SMS. Returns Twilio's message SID for logging / forensic lookup.
export async function sendSms(to: string, body: string): Promise<{ sid: string }> {
  const from = requireEnv('TWILIO_SMS_FROM');
  const msg = await getClient().messages.create({ to, from, body });
  return { sid: msg.sid };
}
