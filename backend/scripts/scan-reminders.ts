// One-shot: scan vaccinations + enqueue any newly-due reminder calls.
// You'd typically run this on server startup (we do, in src/index.ts) plus
// once daily via cron / Task Scheduler. Safe to run as often as you want —
// dedup is by reminder_jobs.vaccination_id UNIQUE + BullMQ deterministic jobId.

import { scanAndEnqueue } from '../src/scheduler/scanAndEnqueue.js';

scanAndEnqueue()
  .then((result) => {
    console.log(`[scan-reminders] done:`, result);
    process.exit(0);
  })
  .catch((err) => {
    console.error('[scan-reminders] failed:', err);
    process.exit(1);
  });
