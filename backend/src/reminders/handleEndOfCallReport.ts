import { prisma } from '../db.js';
import { enqueueCallAttempt2, enqueueSendSms } from '../queue/reminderQueue.js';
import { wasCallAnswered } from '../services/vapiOutbound.js';
import { REMINDER_STATUS } from './status.js';

// NaN-guarded retry delay. Anything non-finite or negative falls back to 1h.
function getRetryDelayMs(): number {
  const parsed = Number(process.env.RETRY_DELAY_MS);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60 * 60 * 1000;
}

/**
 * Called from POST /api/vapi/events when message.type === 'end-of-call-report'.
 * Maps Vapi's end-of-call event onto our reminder state machine.
 *
 * Transitions:
 *   call_1_placed + answered     -> human_reached
 *   call_1_placed + no-answer    -> call_1_no_answer; enqueue call-attempt-2 with RETRY_DELAY_MS
 *   call_2_placed + answered     -> human_reached
 *   call_2_placed + no-answer    -> call_2_no_answer; enqueue send-sms (no delay)
 *
 * All status writes use conditional UPDATEs (WHERE status = expected) so
 * duplicate webhook deliveries can't enqueue a second retry or a duplicate
 * SMS. Webhook MUST be idempotent because Vapi retries on 5xx and may also
 * re-deliver on its own retry policy.
 *
 * Calls placed outside the reminder pipeline (inbound) are ignored — we use
 * metadata.reminderJobId stamped on the outbound call to recognize ours.
 */
export async function handleVapiEndOfCallReport(message: any) {
  // Pull IDs from the Vapi payload. Different Vapi versions stash metadata at
  // slightly different paths, so we check both.
  const callId: string | undefined = message?.call?.id;
  const endedReason: string | undefined = message?.endedReason;
  const reminderJobIdFromMeta: number | undefined =
    message?.call?.metadata?.reminderJobId ?? message?.metadata?.reminderJobId;

  if (!callId) {
    console.warn('[end-of-call] no callId in payload — ignoring');
    return;
  }

  // Find the matching reminder: prefer the metadata ID, fall back to callId.
  const reminder = reminderJobIdFromMeta
    ? await prisma.reminder_jobs.findUnique({
        where: { id: reminderJobIdFromMeta },
      })
    : await prisma.reminder_jobs.findFirst({
        where: { last_call_id: callId },
      });

  // Not one of our outbound calls (probably an inbound webhook event).
  if (!reminder) {
    console.log(`[end-of-call] callId=${callId} is not a reminder call — ignoring`);
    return;
  }

  // Classify the call outcome using the Vapi endedReason.
  const answered = wasCallAnswered(endedReason);
  console.log(
    `[end-of-call] reminder=${reminder.id} status=${reminder.status} ` +
      `endedReason=${endedReason} answered=${answered}`,
  );

  if (answered) {
    // human_reached only fires from the in-flight call states. If the
    // reminder is already terminal (human_reached, sms_sent, failed), the
    // updateMany is a 0-row no-op and we don't overwrite.
    await prisma.reminder_jobs.updateMany({
      where: {
        id: reminder.id,
        status: { in: [REMINDER_STATUS.Call1Placed, REMINDER_STATUS.Call2Placed] },
      },
      data: {
        status: REMINDER_STATUS.HumanReached,
        last_call_status: endedReason ?? 'answered',
        updated_at: new Date(),
      },
    });
    return;
  }

  // No-answer path: branch on which attempt we're on.
  if (reminder.status === REMINDER_STATUS.Call1Placed) {
    // Conditional transition Call1Placed -> Call1NoAnswer.
    const updated = await prisma.reminder_jobs.updateMany({
      where: { id: reminder.id, status: REMINDER_STATUS.Call1Placed },
      data: {
        status: REMINDER_STATUS.Call1NoAnswer,
        last_call_status: endedReason ?? 'no-answer',
        updated_at: new Date(),
      },
    });
    // updated.count === 0 means a duplicate webhook delivery beat us here.
    if (updated.count !== 1) {
      console.log(
        `[end-of-call] reminder=${reminder.id} call_1 transition lost a race — not enqueuing retry`,
      );
      return;
    }
    // Schedule the follow-up call.
    await enqueueCallAttempt2(
      {
        reminderJobId: reminder.id,
        vaccinationId: reminder.vaccination_id,
        customerId: reminder.customer_id,
        petId: reminder.pet_id,
      },
      getRetryDelayMs(),
    );
    console.log(`[end-of-call] enqueued call-attempt-2 for reminder=${reminder.id}`);
    return;
  }

  if (reminder.status === REMINDER_STATUS.Call2Placed) {
    // Conditional transition Call2Placed -> Call2NoAnswer.
    const updated = await prisma.reminder_jobs.updateMany({
      where: { id: reminder.id, status: REMINDER_STATUS.Call2Placed },
      data: {
        status: REMINDER_STATUS.Call2NoAnswer,
        last_call_status: endedReason ?? 'no-answer',
        updated_at: new Date(),
      },
    });
    if (updated.count !== 1) {
      console.log(
        `[end-of-call] reminder=${reminder.id} call_2 transition lost a race — not enqueuing SMS`,
      );
      return;
    }
    // Drop the SMS fallback onto the queue (fires immediately).
    await enqueueSendSms({
      reminderJobId: reminder.id,
      vaccinationId: reminder.vaccination_id,
      customerId: reminder.customer_id,
      petId: reminder.pet_id,
    });
    console.log(`[end-of-call] enqueued send-sms for reminder=${reminder.id}`);
    return;
  }

  // Reminder was in some other state (terminal, or never got to Call*Placed).
  console.warn(
    `[end-of-call] reminder=${reminder.id} unexpected status=${reminder.status} — no action`,
  );
}
