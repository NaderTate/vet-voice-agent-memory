import Twilio from 'twilio';

let _client: ReturnType<typeof Twilio> | null = null;

function getClient() {
  if (_client) return _client;
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) {
    throw new Error('[twilio] TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN must be set in .env');
  }
  _client = Twilio(sid, token);
  return _client;
}

export async function sendSms(to: string, body: string): Promise<{ sid: string }> {
  const from = process.env.TWILIO_SMS_FROM;
  if (!from) {
    throw new Error('[twilio] TWILIO_SMS_FROM must be set in .env (your Twilio phone number)');
  }
  const msg = await getClient().messages.create({ to, from, body });
  return { sid: msg.sid };
}
