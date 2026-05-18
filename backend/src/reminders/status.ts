// Single source of truth for reminder_jobs.status values. String literals
// here are mirrored in db/schema.sql and in human-readable form. Use the
// REMINDER_STATUS const everywhere instead of typing the string inline.

export const REMINDER_STATUS = {
  Pending: 'pending',
  Call1Placed: 'call_1_placed',
  Call1NoAnswer: 'call_1_no_answer',
  Call2Placed: 'call_2_placed',
  Call2NoAnswer: 'call_2_no_answer',
  SmsSent: 'sms_sent',

  // The customer's line was answered and the call ended without a no-answer
  // reason. This does NOT mean they agreed to book; it only means a human
  // (or voicemail-that-took-the-greeting) was reached. A future
  // record_reminder_outcome tool will let the agent set an explicit
  // booked / declined / requested_callback outcome.
  HumanReached: 'human_reached',

  Failed: 'failed',
} as const;

export type ReminderStatus =
  (typeof REMINDER_STATUS)[keyof typeof REMINDER_STATUS];
