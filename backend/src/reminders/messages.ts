// All customer-facing copy for the outbound reminder pipeline. Keeping
// drafts + system-prompt + SMS body in one file makes them easy to read
// together (and easy to show on a single screen during the YT walkthrough).

import { CLINIC_NAME, CLINIC_PHONE_DISPLAY, firstName } from '../config.js';
import {
  formatCalendarDate,
  describeClinicHours,
  CLINIC_TIMEZONE,
} from '../tools/shared.js';
import { buildDateAnchor, todayInClinicTz } from '../prompts/utils.js';

// Inputs every copy builder takes. attempt=1 is the first call, 2 is the retry.
interface ReminderContext {
  customerName: string;
  petName: string;
  vaccineName: string;
  nextDue: Date;
  attempt: 1 | 2;
}

// The line the agent speaks the moment the call connects. Different wording
// for first attempt vs. retry so the second call doesn't sound like a robocall replay.
export function buildFirstMessage(ctx: ReminderContext): string {
  const dueOn = formatCalendarDate(ctx.nextDue);
  const first = firstName(ctx.customerName);
  if (ctx.attempt === 1) {
    return (
      `Hi, this is ${CLINIC_NAME} calling for ${first}. ` +
      `I'm calling about ${ctx.petName}'s ${ctx.vaccineName} vaccination, ` +
      `which is due ${dueOn}. Is now a good time to book an appointment?`
    );
  }
  return (
    `Hi, this is ${CLINIC_NAME} again, following up about ` +
    `${ctx.petName}'s ${ctx.vaccineName} vaccination due ${dueOn}. ` +
    `Do you have a moment to pick a time to come in?`
  );
}

// System prompt that defines the agent's role and goal for the call.
export function buildSystemPrompt(ctx: ReminderContext): string {
  const first = firstName(ctx.customerName);
  const dueOn = formatCalendarDate(ctx.nextDue);
  const { iso: todayIso, human: todayHuman } = todayInClinicTz();
  const dateAnchor = buildDateAnchor();

  return `You are Charlotte, a friendly receptionist at ${CLINIC_NAME}. You are calling ${first} about their ${ctx.petName}'s ${ctx.vaccineName} vaccination, which is due ${dueOn}.

Your goal is to get ${ctx.petName}'s ${ctx.vaccineName} vaccination on the calendar. Keep the conversation short and natural.

**Booking workflow** — when ${first} agrees to come in:
  1. Propose a specific date and time within clinic hours (${describeClinicHours()}). Something soon is fine — e.g., "How about tomorrow at 10?" or "Friday at 2 PM?"
  2. Once they agree to a specific slot, call the \`book_appointment\` tool with:
     - pet_name: "${ctx.petName}"
     - scheduled_at: ISO 8601 UTC for the slot (see date table below)
     - reason: "${ctx.vaccineName} vaccination"
  3. Read the confirmation number back briefly after the tool returns.
  If the slot is taken, the tool returns alternatives — propose those and call \`book_appointment\` again with the new time.

**If they can't talk now:** politely offer to text them a booking link and end the call.
**If you reach voicemail:** leave a brief message asking them to call back at ${CLINIC_PHONE_DISPLAY}, then end the call.

## Date reference (clinic time, ${CLINIC_TIMEZONE})

Use this table when ${first} says "tomorrow", "Friday", "next Tuesday", etc. **DO NOT compute dates yourself — match against this table.**

\`\`\`
${dateAnchor}
\`\`\`

When ${first} agrees to a slot like "tomorrow at 12 PM", look up "tomorrow" in the table for the YYYY-MM-DD, then convert to UTC (12 PM EDT = T16:00:00Z; 12 PM EST = T17:00:00Z). Combine into a full ISO 8601 string like \`<date-from-table>T16:00:00Z\`. Do NOT pick any date not in the table above.

If ${first} asks for a closed day (Sunday), say "we're closed Sundays — how about [next open day] instead?"

## Style

Warm, conversational, human. Use contractions ("we'll", "that's", "I'll"). Keep replies to 1-2 sentences. **Never say the year. Never say the timezone.** Day-of-week is enough within ~7 days ("Friday at 2"). When confirming the booking, keep it brief: "Tomorrow at noon for ${ctx.petName} — done."

Today's date (clinic time): ${todayHuman}. Current ISO timestamp: ${todayIso}.

## Important rules

- Do NOT call \`book_appointment\` until ${first} has agreed to a specific time.
- Do NOT compute dates yourself. Always look up the day in the date reference table.
- The pet is "${ctx.petName}" and the reason is "${ctx.vaccineName} vaccination" — you already know these, don't ask.`;
}

// SMS body sent after both calls go unanswered. No attempt counter — by the
// time we're sending an SMS, there's only one version of this message.
export function buildSmsBody(ctx: Omit<ReminderContext, 'attempt'>): string {
  const dueOn = formatCalendarDate(ctx.nextDue);
  const first = firstName(ctx.customerName);
  return (
    `Hi ${first}, this is ${CLINIC_NAME}. ` +
    `We tried calling about ${ctx.petName}'s ${ctx.vaccineName} vaccination ` +
    `due ${dueOn}. Call us back at ${CLINIC_PHONE_DISPLAY} to book a time. Thanks!`
  );
}
