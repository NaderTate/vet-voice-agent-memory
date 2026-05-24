// Demo-time helper. Forces a known vaccination to fire on a specific clock
// instead of waiting hours for the natural lead time to elapse.
//
// We bypass the natural scanner path because `vaccinations.next_due` is a
// DATE column (UTC-midnight-truncated), so round-tripping a near-future
// timestamp through it loses the time-of-day. Instead the seeder creates
// (or refreshes) the reminder_jobs row directly with scheduled_for = now +
// minutesOut, and enqueues call-attempt-1 with that exact delay.
//
// The vaccination's next_due is bumped to a sensible "tomorrow" so the
// agent's first message has a believable due date to mention on the call.
//
// Usage:
//   bun scripts/seed-demo-reminder.ts                        # default Bailey, Rabies, 2 min out
//   bun scripts/seed-demo-reminder.ts --minutes-out 3        # fires in 3 min
//   bun scripts/seed-demo-reminder.ts --pet Mochi --vaccine FVRCP --minutes-out 1

import { prisma } from '../src/db.js';
import {
  enqueueCallAttempt1,
  reminderQueue,
  callAttempt1JobId,
  callAttempt2JobId,
  smsJobId,
} from '../src/queue/reminderQueue.js';
import { REMINDER_STATUS } from '../src/reminders/status.js';

interface Args {
  petName: string;
  vaccineName: string;
  minutesOut: number;
}

// Minimal --flag value parser, no dependencies.
function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const args: Args = {
    petName: 'Bailey',
    vaccineName: 'Rabies',
    minutesOut: 2,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pet') args.petName = argv[++i];
    else if (a === '--vaccine') args.vaccineName = argv[++i];
    else if (a === '--minutes-out') args.minutesOut = Number(argv[++i]);
  }
  if (!Number.isFinite(args.minutesOut) || args.minutesOut < 0) {
    throw new Error(`--minutes-out must be a non-negative number, got ${argv}`);
  }
  return args;
}

async function main() {
  const args = parseArgs();

  // Resolve the pet + its owner + vaccine list in one query.
  const pet = await prisma.pets.findFirst({
    where: { name: args.petName },
    include: { vaccinations: true, customers: true },
  });
  if (!pet) throw new Error(`No pet named ${args.petName}`);
  if (!pet.customers) throw new Error(`Pet ${args.petName} has no owner`);

  // Match the requested vaccine row case-insensitively.
  const vacc = pet.vaccinations.find(
    (v) => v.vaccine_name.toLowerCase() === args.vaccineName.toLowerCase()
  );
  if (!vacc) {
    throw new Error(
      `${args.petName} has no ${args.vaccineName} vaccination row`
    );
  }

  // Exact moment we want the worker to fire the call.
  const scheduledFor = new Date(Date.now() + args.minutesOut * 60 * 1000);

  // Bump next_due to tomorrow so the system prompt has a believable date.
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  await prisma.vaccinations.update({
    where: { id: vacc.id },
    data: { next_due: tomorrow, status: 'due_soon' },
  });

  // Wipe any prior reminder for this vaccination so the seed starts clean.
  await prisma.reminder_jobs.deleteMany({ where: { vaccination_id: vacc.id } });

  // Also wipe stale BullMQ jobs for this vaccination. Without this, a prior
  // enqueue's deterministic jobId (vacc-${id}-call-1) blocks re-enqueueing —
  // the new add() silently no-ops and the stale job fires referencing a
  // deleted reminder row, leaving nothing scheduled for the new row.
  for (const jobId of [callAttempt1JobId(vacc.id), callAttempt2JobId(vacc.id), smsJobId(vacc.id)]) {
    const existing = await reminderQueue.getJob(jobId);
    if (existing) {
      await existing.remove();
      console.log(`[seed] removed stale BullMQ job ${jobId}`);
    }
  }

  // Fresh tracking row in Pending status.
  const row = await prisma.reminder_jobs.create({
    data: {
      vaccination_id: vacc.id,
      customer_id: pet.customers.id,
      pet_id: pet.id,
      status: REMINDER_STATUS.Pending,
      scheduled_for: scheduledFor,
    },
  });

  // Enqueue the call to fire at scheduledFor.
  await enqueueCallAttempt1(
    {
      reminderJobId: row.id,
      vaccinationId: vacc.id,
      customerId: pet.customers.id,
      petId: pet.id,
    },
    scheduledFor
  );

  console.log(
    `[seed] ${pet.customers.name} / ${pet.name} / ${vacc.vaccine_name}\n` +
      `       reminderJobId=${row.id}\n` +
      `       fires at ${scheduledFor.toISOString()} (~${args.minutesOut} min)\n` +
      `       make sure 'bun run worker' is running`
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[seed] failed:', err);
    process.exit(1);
  });
