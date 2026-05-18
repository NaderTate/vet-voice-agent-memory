import { prisma } from '../db.js';
import { enqueueCallAttempt1 } from '../queue/reminderQueue.js';

const SCAN_WINDOW_DAYS = Number(process.env.REMINDER_SCAN_WINDOW_DAYS ?? 14);
const LEAD_HOURS = Number(process.env.REMINDER_LEAD_HOURS ?? 24);

interface ScanResult {
  scanned: number;
  enqueuedNew: number;
  alreadyTracked: number;
}

/**
 * Find vaccinations with next_due in [today, today + SCAN_WINDOW_DAYS] that
 * don't yet have a reminder_jobs row. Create the row + enqueue a delayed
 * BullMQ job that fires LEAD_HOURS before next_due. Dedup is via the unique
 * constraint on reminder_jobs.vaccination_id + BullMQ's deterministic jobId.
 *
 * Safe to call repeatedly — re-enqueueing the same jobId is a no-op.
 */
export async function scanAndEnqueue(): Promise<ScanResult> {
  const now = new Date();
  const windowEnd = new Date(now);
  windowEnd.setDate(windowEnd.getDate() + SCAN_WINDOW_DAYS);

  const dueRows = await prisma.vaccinations.findMany({
    where: {
      next_due: { gte: startOfDay(now), lte: windowEnd },
      pets: { customers: { phone: { not: '' } } },
    },
    include: { pets: { include: { customers: true } } },
  });

  let enqueuedNew = 0;
  let alreadyTracked = 0;

  for (const vacc of dueRows) {
    if (!vacc.pet_id || !vacc.next_due || !vacc.pets?.customers) continue;
    const customer = vacc.pets.customers;

    const scheduledFor = new Date(vacc.next_due);
    scheduledFor.setHours(scheduledFor.getHours() - LEAD_HOURS);

    // If the call window already passed (e.g. vacc.next_due is in the past),
    // still enqueue with 0 delay — but skip if more than 24h late.
    if (scheduledFor.getTime() < now.getTime() - 24 * 60 * 60 * 1000) {
      continue;
    }

    const existing = await prisma.reminder_jobs.findUnique({
      where: { vaccination_id: vacc.id },
    });
    if (existing) {
      alreadyTracked++;
      continue;
    }

    const row = await prisma.reminder_jobs.create({
      data: {
        vaccination_id: vacc.id,
        customer_id: customer.id,
        pet_id: vacc.pet_id,
        status: 'pending',
        scheduled_for: scheduledFor,
      },
    });

    await enqueueCallAttempt1(
      {
        reminderJobId: row.id,
        vaccinationId: vacc.id,
        customerId: customer.id,
        petId: vacc.pet_id,
      },
      scheduledFor
    );

    enqueuedNew++;
    console.log(
      `[scanner] enqueued call-attempt-1 for vacc=${vacc.id} (${vacc.vaccine_name}) ` +
        `due=${vacc.next_due.toISOString().slice(0, 10)} ` +
        `fireAt=${scheduledFor.toISOString()}`
    );
  }

  return { scanned: dueRows.length, enqueuedNew, alreadyTracked };
}

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
