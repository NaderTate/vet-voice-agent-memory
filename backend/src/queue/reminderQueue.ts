import { Queue } from 'bullmq';
import { redisConnection } from './connection.js';

// Name of the BullMQ queue. Producer and worker must use the same string.
export const REMINDER_QUEUE_NAME = 'outbound-reminders';

// Three job types ride on one queue. Worker dispatches by job name.
export type ReminderJobName =
  | 'call-attempt-1'
  | 'call-attempt-2'
  | 'send-sms';

// Payload every job carries — enough IDs to load the full context from the DB.
export interface ReminderJobData {
  reminderJobId: number;       // PK of our reminder_jobs row
  vaccinationId: number;
  customerId: number;
  petId: number;
}

// Queue handle. defaultJobOptions apply to every enqueue unless overridden.
export const reminderQueue = new Queue<ReminderJobData, void, ReminderJobName>(
  REMINDER_QUEUE_NAME,
  {
    connection: redisConnection,
    defaultJobOptions: {
      // attempts: 1 because every job has irreversible side effects (placing
      // a real call, sending a real SMS). Retrying on application error would
      // double-dial / double-text customers. Retries between attempts ARE
      // modeled, but as separate jobs in a state machine, not BullMQ retries.
      attempts: 1,
      // removeOnComplete: true frees the jobId immediately so a future cycle
      // (e.g., next year's rabies reminder for the same vaccination row) can
      // reuse `vacc-${id}-call-1`. Failures hang around for a week for forensics.
      removeOnComplete: true,
      removeOnFail: { age: 60 * 60 * 24 * 7, count: 10_000 },
    },
  }
);

// Deterministic jobIds. The reminder lifecycle for a single vaccination is
// (call-1) -> (call-2) -> (sms). Each attempt gets its own jobId so dedupe
// is per-attempt — re-running the scanner can't double-enqueue call-1, and
// the webhook handler can't double-enqueue call-2 if it fires twice.
export function callAttempt1JobId(vaccinationId: number) {
  return `vacc-${vaccinationId}-call-1`;
}
export function callAttempt2JobId(vaccinationId: number) {
  return `vacc-${vaccinationId}-call-2`;
}
export function smsJobId(vaccinationId: number) {
  return `vacc-${vaccinationId}-sms`;
}

// Schedule the first call. delay = scheduledFor - now, clamped to >= 0
// (BullMQ rejects negative delays).
export async function enqueueCallAttempt1(
  data: ReminderJobData,
  scheduledFor: Date,
) {
  const delay = Math.max(0, scheduledFor.getTime() - Date.now());
  return reminderQueue.add('call-attempt-1', data, {
    delay,
    jobId: callAttempt1JobId(data.vaccinationId),
  });
}

// Schedule the retry call N ms after no-answer.
export async function enqueueCallAttempt2(
  data: ReminderJobData,
  delayMs: number,
) {
  // Guard against poisoned env values (NaN, Infinity, negative).
  const safeDelay =
    Number.isFinite(delayMs) && delayMs >= 0 ? delayMs : 60 * 60 * 1000;
  return reminderQueue.add('call-attempt-2', data, {
    delay: safeDelay,
    jobId: callAttempt2JobId(data.vaccinationId),
  });
}

// Schedule the SMS fallback. No delay — fires as soon as the worker picks it up.
export async function enqueueSendSms(data: ReminderJobData) {
  return reminderQueue.add('send-sms', data, {
    jobId: smsJobId(data.vaccinationId),
  });
}
