// Tool registry — single source of truth for the Vapi function-call tools.
//
// To add a new tool:
//   1. Create `tools/<my-tool>.ts` exporting NAME, AUDIENCES, definition(publicBaseUrl), handler(callerPhone, args)
//   2. Add it to the `toolList` array below
//   3. The dispatcher route at /api/vapi/tool-call routes by function name automatically.
//      Each branch in assistant.ts calls buildAllToolDefinitions() with its audience
//      ('known' or 'unknown') and only gets the tools relevant to that branch.

import * as bookAppointment from './book-appointment.js';
import * as rescheduleAppointment from './reschedule-appointment.js';
import * as cancelAppointment from './cancel-appointment.js';
import * as registerNewCustomer from './register-new-customer.js';

export type Audience = 'known' | 'unknown';

export interface VapiToolDefinition {
  type: 'function';
  async: boolean;
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required: string[];
    };
  };
  server: { url: string };
  messages?: Array<{ type: string; content: string }>;
}

interface ToolModule {
  NAME: string;
  AUDIENCES: readonly Audience[];
  definition: (publicBaseUrl: string) => VapiToolDefinition;
  handler: (callerPhone: string, args: any) => Promise<string>;
}

const toolList: ToolModule[] = [
  bookAppointment,
  rescheduleAppointment,
  cancelAppointment,
  registerNewCustomer,
];

const toolByName = new Map<string, ToolModule>(toolList.map((t) => [t.NAME, t]));

export function buildAllToolDefinitions(
  publicBaseUrl: string,
  audience: Audience
): VapiToolDefinition[] {
  return toolList
    .filter((t) => t.AUDIENCES.includes(audience))
    .map((t) => t.definition(publicBaseUrl));
}

export async function dispatchToolCall(
  toolName: string,
  callerPhone: string,
  args: unknown,
  audience: Audience
): Promise<string> {
  const tool = toolByName.get(toolName);
  if (!tool) {
    console.warn(`[tools] unknown tool requested: ${toolName}`);
    return `I tried to do something I don't have the ability to do. Let me take a message and have someone get back to you.`;
  }
  // Defense in depth: even if a tool name leaks past the audience-filtered
  // assistant config (e.g., Vapi replays an older session, or the LLM
  // hallucinates a function name), refuse to invoke a tool that wasn't
  // exposed for this audience.
  if (!tool.AUDIENCES.includes(audience)) {
    console.warn(`[tools] audience mismatch: ${toolName} not exposed to ${audience}`);
    return `I can't do that on this call. Let me take a message and have someone follow up.`;
  }
  return tool.handler(callerPhone, args);
}

export const toolNames = toolList.map((t) => t.NAME);
