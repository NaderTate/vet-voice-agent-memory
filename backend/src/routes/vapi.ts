import { Router } from 'express';
import { lookupCaller } from '../lookup.js';
import { buildAssistant } from '../assistant.js';
import { dispatchToolCall, toolNames } from '../tools/index.js';
import { findCustomerByPhone } from '../tools/shared.js';
import { handleVapiEndOfCallReport } from '../reminders/handleEndOfCallReport.js';

export const vapiRouter = Router();

// Assistant request — fires once per inbound call, BEFORE Vapi connects.
// We look up the caller, build a personalized assistant config, return it.

vapiRouter.post('/assistant-request', async (req, res) => {
  const callerNumber: string | undefined = req.body?.message?.customer?.number;

  if (!callerNumber) {
    console.warn('[vapi] inbound webhook missing customer.number — payload keys:', Object.keys(req.body ?? {}));
    return res.status(400).json({ error: 'No caller number in payload' });
  }

  let context = null;
  try {
    context = await lookupCaller(callerNumber);
  } catch (err) {
    console.error('[vapi] lookup failed:', err);
  }

  const assistant = buildAssistant(context);
  res.json({ assistant });
});


vapiRouter.post('/tool-call', async (req, res) => {
  const toolCalls: Array<{
    id: string;
    type?: string;
    function?: { name: string; arguments: string | object };
  }> =
    req.body?.message?.toolCalls ??
    req.body?.message?.toolCallList ??
    [];

  const callerPhone: string | undefined =
    req.body?.message?.call?.customer?.number ??
    req.body?.message?.customer?.number ??
    req.body?.call?.customer?.number;

  if (toolCalls.length === 0) {
    console.warn('[vapi/tool-call] no toolCalls in payload');
    return res.json({ results: [] });
  }

  if (!callerPhone) {
    console.warn('[vapi/tool-call] missing caller phone — refusing all tool calls');
    return res.json({
      results: toolCalls.map((tc) => ({
        toolCallId: tc.id,
        result:
          "I'm having trouble verifying your number on this call. Could you confirm your phone number on file?",
      })),
    });
  }

  // Determine audience from the dialing phone — same identity check as
  // /assistant-request. Lets the dispatcher refuse audience-mismatched tool
  // calls (defense in depth: if Vapi replays an old session or the LLM
  // hallucinates a function name, the registry still gates by audience).
  const customer = await findCustomerByPhone(callerPhone).catch(() => null);
  const audience = customer ? 'known' : 'unknown';

  const results = await Promise.all(
    toolCalls.map(async (tc) => {
      const toolName = tc.function?.name ?? '';
      const rawArgs = tc.function?.arguments ?? {};
      try {
        const args =
          typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs;

        console.log(`[vapi/tool-call] ${toolName}  caller=${callerPhone}  audience=${audience}  args=${JSON.stringify(args)}`);

        const result = await dispatchToolCall(toolName, callerPhone, args, audience);
        return { toolCallId: tc.id, result };
      } catch (err) {
        // Log raw args (string or object) so a JSON.parse failure is debuggable from logs alone.
        const rawForLog =
          typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs);
        console.error(
          `[vapi/tool-call] ${toolName} error — rawArgs=${rawForLog.slice(0, 500)}`,
          err
        );
        return {
          toolCallId: tc.id,
          result:
            'There was a system error. I can take a message and have the front desk call you back shortly.',
        };
      }
    })
  );

  res.json({ results });
});

// Catch-all events webhook — useful for logging call lifecycle (call-end, etc.)
// Also drives the Part-2 outbound-reminder retry pipeline: when a reminder
// call ends with no-answer, we enqueue the next attempt (call-2 or SMS).
vapiRouter.post('/events', async (req, res) => {
  const messageType = req.body?.message?.type;
  console.log(`[vapi] event: ${messageType}`);

  if (messageType === 'end-of-call-report') {
    try {
      await handleVapiEndOfCallReport(req.body?.message);
    } catch (err) {
      console.error('[vapi/events] end-of-call-report handler failed:', err);
      // Don't 500 — Vapi will retry, and we don't want it hammering us if our
      // DB is briefly down. Log + ack.
    }
  }

  res.json({ ok: true });
});

console.log(`[vapi] tools registered: ${toolNames.join(', ')}`);
