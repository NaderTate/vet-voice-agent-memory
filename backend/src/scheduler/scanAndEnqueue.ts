import { prisma } from '../db.js';
import { enqueueCallAttempt1 } from '../queue/reminderQueue.js';
import { REMINDER_STATUS } from '../reminders/status.js';

const SCAN_WINDOW_DAYS = Number(process.env.REMINDER_SCAN_WINDOW_DAYS ?? 14);
const LEAD_HOURS = Number(process.env.REMINDER_LEAD_HOURS ?? 24);

// Past-due cutoff: vaccinations whose scheduled call moment is more than
// this many hours in the past are skipped (with a warning log). Anything
// inside the window gets a 0-delay call so we don't silently drop overdue
// customers.
const PAST_DUE_GRACE_HOURS = 24 * 7; // 1 week

interface ScanResult {
  scanned: number;
  enqueuedNew: number;
  alreadyTracked: number;
  skippedNoPhone: number;
  skippedTooLate: number;
}

const E164_REGEX = /^\+[1-9]\d{6,14}$/;

/**
 * Find vaccinations with next_due in [today, today + SCAN_WINDOW_DAYS] that
 * don't yet have a reminder_jobs row. Create the row + enqueue a delayed
 * call-attempt-1 job that fires LEAD_HOURS before next_due. Dedup is via
 * the unique constraint on reminder_jobs.vaccination_id + BullMQ's
 * deterministic jobId. Safe to call repeatedly.
 */
export async function scanAndEnqueue(): Promise<ScanResult> {
  const now = new Date();
  const windowEnd = new Date(now);
  windowEnd.setDate(windowEnd.getDate() + SCAN_WINDOW_DAYS);

  const dueRows = await prisma.vaccinations.findMany({
    where: {
      next_due: { gte: startOfDay(now), lte: windowEnd },
    },
    include: { pets: { include: { customers: true } } },
  });

  const result: ScanResult = {
    scanned: dueRows.length,
    enqueuedNew: 0,
    alreadyTracked: 0,
    skippedNoPhone: 0,
    skippedTooLate: 0,
  };

  for (const vacc of dueRows) {
    if (!vacc.pet_id || !vacc.next_due || !vacc.pets?.customers) continue;
    const customer = vacc.pets.customers;

    // Phone validation — must exist and look like E.164. Anything else is
    // unreachable, so log and skip rather than handing garbage to Vapi.
    if (!customer.phone || !E164_REGEX.test(customer.phone)) {
      console.warn(
        `[scanner] vacc=${vacc.id} customer=${customer.id} ` +
          `phone is missing or not E.164 (got=${JSON.stringify(customer.phone)}) — skipping`
      );
      result.skippedNoPhone++;
      continue;
    }

    const scheduledFor = new Date(vacc.next_due);
    scheduledFor.setHours(scheduledFor.getHours() - LEAD_HOURS);

    const hoursLate = (now.getTime() - scheduledFor.getTime()) / (3600 * 1000);
    if (hoursLate > PAST_DUE_GRACE_HOURS) {
      console.warn(
        `[scanner] vacc=${vacc.id} call time is ${hoursLate.toFixed(1)}h in the past — too late, skipping`
      );
      result.skippedTooLate++;
      continue;
    }

    // Within grace window but past: fire immediately rather than silently drop.
    const effectiveScheduledFor =
      scheduledFor.getTime() < now.getTime() ? now : scheduledFor;

    // Happy-path: check first to keep Prisma logs quiet on the common case.
    // The try/catch around create is still here as defense in depth for a
    // true cross-instance race (rare; only matters in multi-server setups).
    const existing = await prisma.reminder_jobs.findUnique({
      where: { vaccination_id: vacc.id },
    });
    if (existing) {
      result.alreadyTracked++;
      continue;
    }

    let row;
    try {
      row = await prisma.reminder_jobs.create({
        data: {
          vaccination_id: vacc.id,
          customer_id: customer.id,
          pet_id: vacc.pet_id,
          status: REMINDER_STATUS.Pending,
          scheduled_for: effectiveScheduledFor,
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        result.alreadyTracked++;
        continue;
      }
      throw err;
    }

    await enqueueCallAttempt1(
      {
        reminderJobId: row.id,
        vaccinationId: vacc.id,
        customerId: customer.id,
        petId: vacc.pet_id,
      },
      effectiveScheduledFor
    );

    result.enqueuedNew++;
    console.log(
      `[scanner] enqueued call-attempt-1 vacc=${vacc.id} (${vacc.vaccine_name}) ` +
        `due=${vacc.next_due.toISOString().slice(0, 10)} ` +
        `fireAt=${effectiveScheduledFor.toISOString()}`
    );
  }

  return result;
}

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
