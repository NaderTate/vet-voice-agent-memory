import { prisma } from '../db.js';
import { enqueueCallAttempt1 } from '../queue/reminderQueue.js';
import { REMINDER_STATUS } from '../reminders/status.js';

// How many days ahead we look for upcoming vaccines. Tunable via
// REMINDER_SCAN_WINDOW_DAYS (default 14). Non-finite / non-positive values
// fall back to the default so a poisoned env can't disable the scanner.
function getScanWindowDays(): number {
  const raw = Number(process.env.REMINDER_SCAN_WINDOW_DAYS);
  return Number.isFinite(raw) && raw > 0 ? raw : 14;
}
// How many hours before next_due to place the first call. Tunable via
// REMINDER_LEAD_HOURS (default 24). Same fallback guard.
function getLeadHours(): number {
  const raw = Number(process.env.REMINDER_LEAD_HOURS);
  return Number.isFinite(raw) && raw > 0 ? raw : 24;
}

// Counts returned by scanAndEnqueue, used for logging and tests.
interface ScanResult {
  scanned: number;
  enqueuedNew: number;
  alreadyTracked: number;
  skippedNoPhone: number;
}

// E.164 phone format: leading +, country code (1-9), then 6-14 more digits.
const E164_REGEX = /^\+[1-9]\d{6,14}$/;

/**
 * Find vaccinations with next_due in [today, today + SCAN_WINDOW_DAYS] that
 * don't yet have a reminder_jobs row. Create the row + enqueue a delayed
 * call-attempt-1 job that fires LEAD_HOURS before next_due. Dedup is via
 * the unique constraint on reminder_jobs.vaccination_id + BullMQ's
 * deterministic jobId. Safe to call repeatedly.
 */
export async function scanAndEnqueue(): Promise<ScanResult> {
  // Resolve env tunables once per call so updates take effect on the next scan.
  const scanWindowDays = getScanWindowDays();
  const leadHours = getLeadHours();

  // "Right now" — reused for the DB lower bound and the lateness math.
  const now = new Date();
  // Upper bound of the lookahead window (today + scanWindowDays).
  const windowEnd = new Date(now);
  windowEnd.setDate(windowEnd.getDate() + scanWindowDays);

  // Pull every vaccine due inside the window, plus its pet + owner in one query.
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
  };

  for (const vacc of dueRows) {
    // Skip orphan / malformed rows defensively.
    if (!vacc.pet_id || !vacc.next_due || !vacc.pets?.customers) continue;
    const customer = vacc.pets.customers;

    // Phone validation — must exist and look like E.164. Anything else is
    // unreachable, so log and skip rather than handing garbage to Vapi.
    if (!customer.phone || !E164_REGEX.test(customer.phone)) {
      console.warn(
        `[scanner] vacc=${vacc.id} customer=${customer.id} ` +
          `phone is missing or not E.164 (got=${JSON.stringify(customer.phone)}) — skipping`,
      );
      result.skippedNoPhone++;
      continue;
    }

    // When to fire the first call = due date minus the lead time.
    const scheduledFor = new Date(vacc.next_due);
    scheduledFor.setHours(scheduledFor.getHours() - leadHours);

    // If the call time has already passed (vaccine due today or yesterday),
    // fire immediately rather than asking BullMQ for a negative delay.
    const effectiveScheduledFor = scheduledFor.getTime() < now.getTime() ? now : scheduledFor;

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

    // Create the tracking row in Pending status.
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
      // P2002 = Prisma unique-constraint violation. Another process beat us
      // to inserting this reminder — treat as already-tracked.
      if (err?.code === 'P2002') {
        result.alreadyTracked++;
        continue;
      }
      throw err;
    }

    // Drop the delayed call-attempt-1 job onto Redis. BullMQ holds it until
    // effectiveScheduledFor before handing it to the worker.
    await enqueueCallAttempt1(
      {
        reminderJobId: row.id,
        vaccinationId: vacc.id,
        customerId: customer.id,
        petId: vacc.pet_id,
      },
      effectiveScheduledFor,
    );

    result.enqueuedNew++;
    console.log(
      `[scanner] enqueued call-attempt-1 vacc=${vacc.id} (${vacc.vaccine_name}) ` +
        `due=${vacc.next_due.toISOString().slice(0, 10)} ` +
        `fireAt=${effectiveScheduledFor.toISOString()}`,
    );
  }

  return result;
}

// Zero out hours/min/sec so the window starts at midnight local time.
function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
