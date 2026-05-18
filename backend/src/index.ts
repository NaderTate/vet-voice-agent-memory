import express from 'express';
import { vapiRouter } from './routes/vapi.js';
import { scanAndEnqueue } from './scheduler/scanAndEnqueue.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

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

app.listen(PORT, async () => {
  console.log(`[backend] listening on http://localhost:${PORT}`);
  console.log(`[backend] expose with ngrok: ngrok http ${PORT}`);

  // Boot-time scan: enqueue delayed reminder jobs for upcoming vaccinations.
  // Idempotent — re-runs are a no-op for already-tracked reminders.
  try {
    const result = await scanAndEnqueue();
    console.log(
      `[backend] reminder scan: scanned=${result.scanned} ` +
        `enqueuedNew=${result.enqueuedNew} alreadyTracked=${result.alreadyTracked}`
    );
  } catch (err) {
    console.error('[backend] reminder scan failed (continuing):', err);
  }
});
