// Single source of truth for reminder_jobs.status values. String literals
// here are mirrored in db/schema.sql and in human-readable form. Use the
// REMINDER_STATUS const everywhere instead of typing the string inline.

export const REMINDER_STATUS = {
  // Newly created reminder; call-attempt-1 hasn't fired yet.
  Pending: 'pending',
  // call-attempt-1 placed via Vapi; waiting for the end-of-call webhook.
  Call1Placed: 'call_1_placed',
  // call-attempt-1 ended without a human; call-attempt-2 enqueued with delay.
  Call1NoAnswer: 'call_1_no_answer',
  // Retry call placed; waiting for the end-of-call webhook.
  Call2Placed: 'call_2_placed',
  // Retry also unanswered; SMS fallback is enqueued (no delay).
  Call2NoAnswer: 'call_2_no_answer',
  // Terminal: SMS fallback was sent successfully.
  SmsSent: 'sms_sent',

  // The customer's line was answered and the call ended without a no-answer
  // reason. This does NOT mean they agreed to book; it only means a human
  // (or voicemail-that-took-the-greeting) was reached. A future
  // record_reminder_outcome tool will let the agent set an explicit
  // booked / declined / requested_callback outcome.
  HumanReached: 'human_reached',

  // Terminal: something went wrong and we've given up on this reminder.
  Failed: 'failed',
} as const;

// Union of every status string — use in DB column / function signatures.
export type ReminderStatus =
  (typeof REMINDER_STATUS)[keyof typeof REMINDER_STATUS];
