// Demo-time helper: pick a known caller (Sarah Chen's Bailey) and force one
// of her vaccinations to be due "1 day from now + a few minutes" so the
// reminder pipeline fires on camera.
//
// Usage:
//   bun run demo:seed-reminder                      # default: Bailey, Rabies, due tomorrow
//   bun run demo:seed-reminder -- --minutes-out 3   # fires the call in 3 minutes
//
// Combined with RETRY_DELAY_MS=15000 in .env, you can film the full
// call-1 -> call-2 -> SMS chain in under a minute.

import { prisma } from '../src/db.js';
import { scanAndEnqueue } from '../src/scheduler/scanAndEnqueue.js';

interface Args {
  petName: string;
  vaccineName: string;
  minutesOut: number; // how many minutes from now until next_due
  leadHours: number;  // matches REMINDER_LEAD_HOURS in .env
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const args: Args = {
    petName: 'Bailey',
    vaccineName: 'Rabies',
    minutesOut: Number(process.env.REMINDER_LEAD_HOURS ?? 24) * 60 + 2, // fire ~2 min after scan
    leadHours: Number(process.env.REMINDER_LEAD_HOURS ?? 24),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pet') args.petName = argv[++i];
    else if (a === '--vaccine') args.vaccineName = argv[++i];
    else if (a === '--minutes-out') args.minutesOut = Number(argv[++i]);
  }
  return args;
}

async function main() {
  const args = parseArgs();

  const pet = await prisma.pets.findFirst({
    where: { name: args.petName },
    include: { vaccinations: true, customers: true },
  });
  if (!pet) throw new Error(`No pet named ${args.petName}`);

  const vacc = pet.vaccinations.find(
    (v) => v.vaccine_name.toLowerCase() === args.vaccineName.toLowerCase()
  );
  if (!vacc) {
    throw new Error(
      `${args.petName} has no ${args.vaccineName} vaccination row`
    );
  }

  const nextDue = new Date(Date.now() + args.minutesOut * 60 * 1000);
  // Vaccinations.next_due is a DATE column. We need next_due to land on a
  // calendar day such that (next_due - leadHours) lands in the near future.
  // Simplest: bump next_due to the day that puts the call ~minutesOut from now.
  const callFireAt = new Date(Date.now() + args.minutesOut * 60 * 1000);
  const targetNextDue = new Date(
    callFireAt.getTime() + args.leadHours * 60 * 60 * 1000
  );

  await prisma.vaccinations.update({
    where: { id: vacc.id },
    data: {
      next_due: targetNextDue,
      status: 'due_soon',
    },
  });

  // Wipe any prior reminder_job for this vaccination so the scanner picks it
  // up fresh.
  await prisma.reminder_jobs.deleteMany({
    where: { vaccination_id: vacc.id },
  });

  console.log(
    `[seed] ${pet.customers?.name} / ${pet.name} / ${vacc.vaccine_name} -> ` +
      `next_due=${targetNextDue.toISOString().slice(0, 10)}, ` +
      `call will fire at ${callFireAt.toISOString()} ` +
      `(~${args.minutesOut} min from now)`
  );

  const result = await scanAndEnqueue();
  console.log(`[seed] scan result:`, result);
  console.log(
    `[seed] make sure 'bun run worker' is running so the job gets picked up.`
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[seed] failed:', err);
    process.exit(1);
  });
