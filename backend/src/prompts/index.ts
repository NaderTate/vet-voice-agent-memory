// Prompt builders — keeps the long prompt text out of assistant.ts so the
// orchestration logic stays readable. Add new audiences (e.g., a vet-portal
// caller) as their own file here and re-export from this index.

export {
  buildKnownCallerFirstMessage,
  buildKnownCallerSystemPrompt,
} from './known-caller.js';

export {
  UNKNOWN_CALLER_FIRST_MESSAGE,
  buildUnknownCallerSystemPrompt,
} from './unknown-caller.js';
