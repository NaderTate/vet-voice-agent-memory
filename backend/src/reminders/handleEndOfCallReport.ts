import { prisma } from '../db.js';
import {
  enqueueCallAttempt2,
  enqueueSendSms,
} from '../queue/reminderQueue.js';
import { isNoAnswerEndedReason } from '../services/vapiOutbound.js';

const RETRY_DELAY_MS = Number(process.env.RETRY_DELAY_MS ?? 60 * 60 * 1000);

/**
 * Called from POST /api/vapi/events when message.type === 'end-of-call-report'.
 * Looks the call up by Vapi callId in reminder_jobs; if found, decides what
 * happens next:
 *
 *   call_1_placed + no-answer  -> enqueue call-attempt-2 with RETRY_DELAY_MS
 *   call_1_placed + answered   -> mark confirmed
 *   call_2_placed + no-answer  -> enqueue send-sms (no delay)
 *   call_2_placed + answered   -> mark confirmed
 *
 * Calls placed outside the reminder pipeline (inbound, tool-driven, etc.) are
 * ignored — we use the metadata.reminderJobId we stamped on the outbound call
 * to recognize ours.
 */
export async function handleVapiEndOfCallReport(message: any) {
  const callId: string | undefined = message?.call?.id;
  const endedReason: string | undefined = message?.endedReason;
  const reminderJobIdFromMeta: number | undefined =
    message?.call?.metadata?.reminderJobId ??
    message?.metadata?.reminderJobId;

  if (!callId) {
    console.warn('[end-of-call] no callId in payload — ignoring');
    return;
  }

  // Prefer metadata lookup (exact match, survives schema changes), fall back
  // to last_call_id lookup so we still match if metadata didn't round-trip.
  const reminder = reminderJobIdFromMeta
    ? await prisma.reminder_jobs.findUnique({
        where: { id: reminderJobIdFromMeta },
      })
    : await prisma.reminder_jobs.findFirst({
        where: { last_call_id: callId },
      });

  if (!reminder) {
    console.log(
      `[end-of-call] callId=${callId} is not a reminder call — ignoring`
    );
    return;
  }

  const noAnswer = isNoAnswerEndedReason(endedReason);
  console.log(
    `[end-of-call] reminder=${reminder.id} status=${reminder.status} ` +
      `endedReason=${endedReason} noAnswer=${noAnswer}`
  );

  if (!noAnswer) {
    // Someone picked up. Whether they actually booked is the agent's problem;
    // for the reminder pipeline, the human-touched-it threshold is enough.
    await prisma.reminder_jobs.update({
      where: { id: reminder.id },
      data: {
        status: 'confirmed',
        last_call_status: endedReason ?? 'completed',
        updated_at: new Date(),
      },
    });
    return;
  }

  // No-answer path. Branch on which attempt this was.
  if (reminder.status === 'call_1_placed') {
    await prisma.reminder_jobs.update({
      where: { id: reminder.id },
      data: {
        status: 'call_1_no_answer',
        last_call_status: endedReason ?? 'no-answer',
        updated_at: new Date(),
      },
    });
    await enqueueCallAttempt2(
      {
        reminderJobId: reminder.id,
        vaccinationId: reminder.vaccination_id,
        customerId: reminder.customer_id,
        petId: reminder.pet_id,
      },
      RETRY_DELAY_MS
    );
    console.log(
      `[end-of-call] enqueued call-attempt-2 for reminder=${reminder.id} ` +
        `(fires in ${RETRY_DELAY_MS}ms)`
    );
    return;
  }

  if (reminder.status === 'call_2_placed') {
    await prisma.reminder_jobs.update({
      where: { id: reminder.id },
      data: {
        status: 'call_2_no_answer',
        last_call_status: endedReason ?? 'no-answer',
        updated_at: new Date(),
      },
    });
    await enqueueSendSms({
      reminderJobId: reminder.id,
      vaccinationId: reminder.vaccination_id,
      customerId: reminder.customer_id,
      petId: reminder.pet_id,
    });
    console.log(
      `[end-of-call] enqueued send-sms for reminder=${reminder.id}`
    );
    return;
  }

  console.warn(
    `[end-of-call] reminder=${reminder.id} unexpected status=${reminder.status} — no action`
  );
}
