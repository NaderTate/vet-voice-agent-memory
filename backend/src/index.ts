import express from 'express';
import { vapiRouter } from './routes/vapi.js';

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

app.listen(PORT, () => {
  console.log(`[backend] listening on http://localhost:${PORT}`);
  console.log(`[backend] expose with ngrok: ngrok http ${PORT}`);
});
