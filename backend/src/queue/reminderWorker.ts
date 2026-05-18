import { Worker, Job } from 'bullmq';
import { redisConnection } from './connection.js';
import {
  REMINDER_QUEUE_NAME,
  ReminderJobData,
  ReminderJobName,
} from './reminderQueue.js';
import { prisma } from '../db.js';
import { placeOutboundCall } from '../services/vapiOutbound.js';
import { sendSms } from '../services/twilio.js';
import {
  buildFirstMessage,
  buildSystemPrompt,
  buildSmsBody,
} from '../reminders/messages.js';

async function loadJobContext(data: ReminderJobData) {
  const [customer, pet, vaccination] = await Promise.all([
    prisma.customers.findUnique({ where: { id: data.customerId } }),
    prisma.pets.findUnique({ where: { id: data.petId } }),
    prisma.vaccinations.findUnique({ where: { id: data.vaccinationId } }),
  ]);
  if (!customer || !pet || !vaccination) {
    throw new Error(
      `[reminder-worker] missing context — customer=${!!customer} pet=${!!pet} vacc=${!!vaccination}`
    );
  }
  return {
    customer,
    pet,
    vaccination,
    customerFirstName: customer.name.split(' ')[0] ?? customer.name,
    nextDueIso: vaccination.next_due
      ? vaccination.next_due.toISOString().slice(0, 10)
      : '',
  };
}

async function handleCallAttempt(
  job: Job<ReminderJobData, void, ReminderJobName>,
  attempt: 1 | 2
) {
  const ctx = await loadJobContext(job.data);

  const reminderRow = await prisma.reminder_jobs.findUnique({
    where: { id: job.data.reminderJobId },
  });
  if (reminderRow?.status === 'confirmed') {
    console.log(
      `[reminder-worker] reminder ${job.data.reminderJobId} already confirmed — skipping ${job.name}`
    );
    return;
  }

  const firstMessage = buildFirstMessage({
    customerFirstName: ctx.customerFirstName,
    petName: ctx.pet.name,
    vaccineName: ctx.vaccination.vaccine_name,
    nextDueIso: ctx.nextDueIso,
    attempt,
  });
  const systemPrompt = buildSystemPrompt({
    customerFirstName: ctx.customerFirstName,
    petName: ctx.pet.name,
    vaccineName: ctx.vaccination.vaccine_name,
    nextDueIso: ctx.nextDueIso,
    attempt,
  });

  console.log(
    `[reminder-worker] call-attempt-${attempt} -> ${ctx.customer.phone} ` +
      `(${ctx.customerFirstName} / ${ctx.pet.name} / ${ctx.vaccination.vaccine_name})`
  );

  const result = await placeOutboundCall({
    toNumber: ctx.customer.phone,
    firstMessage,
    systemPrompt,
    metadata: {
      reminderJobId: job.data.reminderJobId,
      vaccinationId: job.data.vaccinationId,
      attempt,
    },
  });

  await prisma.reminder_jobs.update({
    where: { id: job.data.reminderJobId },
    data: {
      status: attempt === 1 ? 'call_1_placed' : 'call_2_placed',
      attempt_count: attempt,
      last_call_id: result.callId,
      last_call_status: result.status,
      updated_at: new Date(),
    },
  });

  console.log(
    `[reminder-worker] call placed callId=${result.callId} status=${result.status}`
  );
}

async function handleSendSms(job: Job<ReminderJobData, void, ReminderJobName>) {
  const ctx = await loadJobContext(job.data);

  const reminderRow = await prisma.reminder_jobs.findUnique({
    where: { id: job.data.reminderJobId },
  });
  if (reminderRow?.status === 'confirmed') {
    console.log(
      `[reminder-worker] reminder ${job.data.reminderJobId} already confirmed — skipping SMS`
    );
    return;
  }

  const body = buildSmsBody({
    customerFirstName: ctx.customerFirstName,
    petName: ctx.pet.name,
    vaccineName: ctx.vaccination.vaccine_name,
    nextDueIso: ctx.nextDueIso,
  });

  console.log(
    `[reminder-worker] send-sms -> ${ctx.customer.phone} (${ctx.customerFirstName})`
  );

  const { sid } = await sendSms(ctx.customer.phone, body);

  await prisma.reminder_jobs.update({
    where: { id: job.data.reminderJobId },
    data: {
      status: 'sms_sent',
      last_call_id: sid, // reuse the column to track the SMS id for audit
      last_call_status: 'sms_sent',
      updated_at: new Date(),
    },
  });

  console.log(`[reminder-worker] sms sent sid=${sid}`);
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
    { connection: redisConnection, concurrency: 5 }
  );

  worker.on('completed', (job) => {
    console.log(`[reminder-worker] ✔ completed ${job.name} (jobId=${job.id})`);
  });
  worker.on('failed', (job, err) => {
    console.error(
      `[reminder-worker] ✗ failed ${job?.name} (jobId=${job?.id}): ${err.message}`
    );
  });

  console.log(`[reminder-worker] started on queue '${REMINDER_QUEUE_NAME}'`);
  return worker;
}
