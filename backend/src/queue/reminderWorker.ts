import { Worker, Job } from 'bullmq';
import { redisConnection } from './connection.js';
import {
  REMINDER_QUEUE_NAME,
  ReminderJobData,
  ReminderJobName,
} from './reminderQueue.js';
import { prisma } from '../db.js';
import { normalizePhone } from '../lookup.js';
import { placeOutboundCall } from '../services/vapiOutbound.js';
import { sendSms } from '../services/twilio.js';
import {
  buildFirstMessage,
  buildSystemPrompt,
  buildSmsBody,
} from '../reminders/messages.js';
import { REMINDER_STATUS, type ReminderStatus } from '../reminders/status.js';

interface JobContext {
  customer: { id: number; name: string; phone: string };
  pet: { id: number; name: string };
  vaccination: { id: number; vaccine_name: string; next_due: Date };
}

async function loadJobContext(data: ReminderJobData): Promise<JobContext> {
  const [customer, pet, vaccination] = await Promise.all([
    prisma.customers.findUnique({ where: { id: data.customerId } }),
    prisma.pets.findUnique({ where: { id: data.petId } }),
    prisma.vaccinations.findUnique({ where: { id: data.vaccinationId } }),
  ]);
  if (!customer || !pet || !vaccination || !vaccination.next_due) {
    throw new Error(
      `[reminder-worker] missing context — customer=${!!customer} pet=${!!pet} ` +
        `vacc=${!!vaccination} next_due=${vaccination?.next_due}`
    );
  }
  return {
    customer: { id: customer.id, name: customer.name, phone: customer.phone },
    pet: { id: pet.id, name: pet.name },
    vaccination: {
      id: vaccination.id,
      vaccine_name: vaccination.vaccine_name,
      next_due: vaccination.next_due,
    },
  };
}

// Status-machine guard: only allow placing a call when the reminder is in
// a state that expects that specific attempt. Any other state (already
// placed, already reached, already SMS'd, terminal failure) means the job
// is stale — return silently rather than dialing again.
function isReadyForAttempt(current: string, attempt: 1 | 2): boolean {
  if (attempt === 1) return current === REMINDER_STATUS.Pending;
  return current === REMINDER_STATUS.Call1NoAnswer;
}

async function handleCallAttempt(
  job: Job<ReminderJobData, void, ReminderJobName>,
  attempt: 1 | 2
) {
  const reminder = await prisma.reminder_jobs.findUnique({
    where: { id: job.data.reminderJobId },
  });
  if (!reminder) {
    console.warn(
      `[reminder-worker] reminder ${job.data.reminderJobId} no longer exists — skipping ${job.name}`
    );
    return;
  }
  if (!isReadyForAttempt(reminder.status, attempt)) {
    console.log(
      `[reminder-worker] reminder ${reminder.id} status=${reminder.status} ` +
        `not ready for ${job.name} — skipping (stale job)`
    );
    return;
  }

  const ctx = await loadJobContext(job.data);
  const toNumber = normalizePhone(ctx.customer.phone);

  const firstMessage = buildFirstMessage({
    customerName: ctx.customer.name,
    petName: ctx.pet.name,
    vaccineName: ctx.vaccination.vaccine_name,
    nextDue: ctx.vaccination.next_due,
    attempt,
  });
  const systemPrompt = buildSystemPrompt({
    customerName: ctx.customer.name,
    petName: ctx.pet.name,
    vaccineName: ctx.vaccination.vaccine_name,
    nextDue: ctx.vaccination.next_due,
    attempt,
  });

  console.log(
    `[reminder-worker] placing call-attempt-${attempt} reminderId=${reminder.id} ` +
      `vaccId=${ctx.vaccination.id} (${ctx.vaccination.vaccine_name})`
  );

  const result = await placeOutboundCall({
    toNumber,
    firstMessage,
    systemPrompt,
    metadata: {
      reminderJobId: reminder.id,
      vaccinationId: ctx.vaccination.id,
      attempt,
    },
  });

  // Conditional update — only flip the row if it's still in the expected
  // pre-state. Protects against a stale duplicate worker beating us to it.
  const expectedFrom: ReminderStatus =
    attempt === 1 ? REMINDER_STATUS.Pending : REMINDER_STATUS.Call1NoAnswer;
  const nextStatus: ReminderStatus =
    attempt === 1 ? REMINDER_STATUS.Call1Placed : REMINDER_STATUS.Call2Placed;

  await prisma.reminder_jobs.updateMany({
    where: { id: reminder.id, status: expectedFrom },
    data: {
      status: nextStatus,
      attempt_count: attempt,
      last_call_id: result.callId,
      last_call_status: 'placed',
      updated_at: new Date(),
    },
  });

  console.log(
    `[reminder-worker] call placed callId=${result.callId} vapiStatus=${result.status}`
  );
}

async function handleSendSms(job: Job<ReminderJobData, void, ReminderJobName>) {
  const reminder = await prisma.reminder_jobs.findUnique({
    where: { id: job.data.reminderJobId },
  });
  if (!reminder) return;
  if (reminder.status !== REMINDER_STATUS.Call2NoAnswer) {
    console.log(
      `[reminder-worker] reminder ${reminder.id} status=${reminder.status} ` +
        `not ready for send-sms — skipping (stale job)`
    );
    return;
  }

  const ctx = await loadJobContext(job.data);
  const toNumber = normalizePhone(ctx.customer.phone);

  const body = buildSmsBody({
    customerName: ctx.customer.name,
    petName: ctx.pet.name,
    vaccineName: ctx.vaccination.vaccine_name,
    nextDue: ctx.vaccination.next_due,
  });

  console.log(`[reminder-worker] sending SMS reminderId=${reminder.id}`);

  const { sid } = await sendSms(toNumber, body);

  await prisma.reminder_jobs.updateMany({
    where: { id: reminder.id, status: REMINDER_STATUS.Call2NoAnswer },
    data: {
      status: REMINDER_STATUS.SmsSent,
      last_sms_sid: sid,
      updated_at: new Date(),
    },
  });

  console.log(`[reminder-worker] SMS sent sid=${sid}`);
}

export function startReminderWorker() {
  const worker = new Worker<ReminderJobData, void, ReminderJobName>(
    REMINDER_QUEUE_NAME,
    async (job) => {
      switch (job.name) {
        case 'call-attempt-1':
          return handleCallAttempt(job, 1);
        case 'call-attempt-2':
          return handleCallAttempt(job, 2);
        case 'send-sms':
          return handleSendSms(job);
        default:
          throw new Error(`[reminder-worker] unknown job name: ${job.name}`);
      }
    },
    {
      connection: redisConnection,
      concurrency: 5,
      // Vapi POST + DB write can take a few seconds. Bumped well above the
      // default 30s so we don't release the lock mid-call-placement.
      lockDuration: 120_000,
      stalledInterval: 60_000,
    }
  );

  worker.on('completed', (job) => {
    console.log(`[reminder-worker] completed ${job.name} jobId=${job.id}`);
  });
  worker.on('failed', (job, err) => {
    console.error(
      `[reminder-worker] failed ${job?.name} jobId=${job?.id}: ${err.message}`
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`[reminder-worker] received ${signal}, draining...`);
    await worker.close(); // BullMQ awaits active jobs to finish, up to lockDuration
    console.log('[reminder-worker] drained, exiting');
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  console.log(`[reminder-worker] started on queue '${REMINDER_QUEUE_NAME}'`);
  return worker;
}
