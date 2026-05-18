// Worker entrypoint — runs the BullMQ consumer for the outbound-reminders queue.
// Run this in a separate terminal alongside `bun run dev`:
//
//   bun run worker
//
// Splitting worker from web server is a good pattern even at our scale: a
// slow Vapi call can't block the Express event loop, and worker concurrency
// scales independently in prod.
//
// SIGINT/SIGTERM handlers are registered inside startReminderWorker so the
// process drains in-flight jobs (up to lockDuration) before exiting.

import { startReminderWorker } from '../src/queue/reminderWorker.js';

startReminderWorker();
