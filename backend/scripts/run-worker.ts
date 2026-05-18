// Worker entrypoint — runs the BullMQ consumer for the outbound-reminders queue.
// Run this in a separate terminal alongside `bun run dev`:
//
//   bun run worker
//
// Splitting worker from web server is a good pattern even at our scale: it
// means a slow Vapi call can't block the Express event loop, and you can
// scale worker concurrency independently in prod.

import { startReminderWorker } from '../src/queue/reminderWorker.js';

startReminderWorker();

// Keep the process alive — BullMQ worker holds open handles, but be explicit.
process.on('SIGINT', () => {
  console.log('\n[worker] shutting down...');
  process.exit(0);
});
