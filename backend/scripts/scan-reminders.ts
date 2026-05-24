// One-shot: scan vaccinations + enqueue any newly-due reminder calls.
// The web server (src/index.ts) already runs this on boot and on a recurring
// interval (REMINDER_SCAN_INTERVAL_MINUTES, default 5 min), so you usually
// don't need this script. Keep it for ad-hoc runs from cron / Task Scheduler
// or when triaging by hand. Safe to run as often as you want — dedup is by
// reminder_jobs.vaccination_id UNIQUE + BullMQ deterministic jobId.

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
