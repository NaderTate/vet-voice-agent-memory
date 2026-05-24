import express from 'express';
import { vapiRouter } from './routes/vapi.js';
import { scanAndEnqueue } from './scheduler/scanAndEnqueue.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// How often to re-scan for newly-due vaccinations (in minutes). Default 5 min.
// Tunable via REMINDER_SCAN_INTERVAL_MINUTES. The scan is idempotent (dedup
// by reminder_jobs.vaccination_id UNIQUE + BullMQ deterministic jobId), so
// running it frequently is cheap and safe — it just no-ops on already-tracked
// reminders.
const DEFAULT_SCAN_INTERVAL_MIN = 5;
function getScanIntervalMs(): number {
  const raw = Number(process.env.REMINDER_SCAN_INTERVAL_MINUTES);
  const minutes = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_SCAN_INTERVAL_MIN;
  return minutes * 60 * 1000;
}

app.use(express.json({ limit: '1mb' }));

app.get('/', (_req, res) => {
  res.json({
    service: 'Brookside Vet — Voice Agent Demo',
    endpoints: {
      vapiAssistantRequest: 'POST /api/vapi/assistant-request',
      vapiEvents: 'POST /api/vapi/events',
    },
  });
});

app.use('/api/vapi', vapiRouter);

// Run scanAndEnqueue() safely, guarding against overlapping invocations so a
// slow DB / Redis can't pile up concurrent scans. Errors are logged but never
// thrown — the recurring loop must survive a single bad run.
let scanInFlight = false;
async function runScan(label: string) {
  if (scanInFlight) {
    console.log(`[backend] reminder scan (${label}) skipped — previous run still in flight`);
    return;
  }
  scanInFlight = true;
  try {
    const result = await scanAndEnqueue();
    console.log(
      `[backend] reminder scan (${label}): scanned=${result.scanned} ` +
        `enqueuedNew=${result.enqueuedNew} alreadyTracked=${result.alreadyTracked} ` +
        `skippedNoPhone=${result.skippedNoPhone}`
    );
  } catch (err) {
    console.error(`[backend] reminder scan (${label}) failed (continuing):`, err);
  } finally {
    scanInFlight = false;
  }
}

const server = app.listen(PORT, async () => {
  console.log(`[backend] listening on http://localhost:${PORT}`);
  console.log(`[backend] expose with ngrok: ngrok http ${PORT}`);

  // Boot-time scan: catches anything that became due while the server was down.
  await runScan('boot');

  // Recurring scan: picks up vaccinations entering the lookahead window over
  // time, so reminders keep flowing without restarting the process. Returns
  // immediately and runs on the next tick.
  const intervalMs = getScanIntervalMs();
  console.log(`[backend] recurring reminder scan every ${intervalMs / 60_000} min`);
  const scanInterval = setInterval(() => void runScan('recurring'), intervalMs);
  // Don't keep the event loop alive solely on this timer.
  scanInterval.unref?.();

  // Stop the recurring scan cleanly when the process is asked to exit.
  const shutdown = (signal: string) => {
    console.log(`[backend] received ${signal}, stopping scanner + server`);
    clearInterval(scanInterval);
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
});
