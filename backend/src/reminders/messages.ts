// All customer-facing copy for the outbound reminder pipeline. Keeping
// drafts + system-prompt + SMS body in one file makes them easy to read
// together (and easy to show on a single screen during the YT walkthrough).

import { CLINIC_NAME, CLINIC_PHONE_DISPLAY, firstName } from '../config.js';
import {
  formatDateInClinicTz,
  describeClinicHours,
} from '../tools/shared.js';

interface ReminderContext {
  customerName: string;
  petName: string;
  vaccineName: string;
  nextDue: Date;
  attempt: 1 | 2;
}

export function buildFirstMessage(ctx: ReminderContext): string {
  const dueOn = formatDateInClinicTz(ctx.nextDue);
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

export function buildSystemPrompt(ctx: ReminderContext): string {
  const first = firstName(ctx.customerName);
  return (
    `You are Charlotte, a friendly receptionist at ${CLINIC_NAME}. ` +
    `You are calling ${first} about their ${ctx.petName}'s ` +
    `${ctx.vaccineName} vaccination, which is due ${formatDateInClinicTz(ctx.nextDue)}. ` +
    `\n\nYour job: confirm they want to book an appointment, suggest a time ` +
    `during clinic hours (${describeClinicHours()}), and naturally wrap ` +
    `the call. Keep responses short (1-2 sentences). If they say they can't ` +
    `talk now, politely offer to text them a booking link instead and end the call. ` +
    `If you reach voicemail, say a brief message asking them to call back at ` +
    `${CLINIC_PHONE_DISPLAY}, then end the call.`
  );
}

export function buildSmsBody(ctx: Omit<ReminderContext, 'attempt'>): string {
  const dueOn = formatDateInClinicTz(ctx.nextDue);
  const first = firstName(ctx.customerName);
  return (
    `Hi ${first}, this is ${CLINIC_NAME}. ` +
    `We tried calling about ${ctx.petName}'s ${ctx.vaccineName} vaccination ` +
    `due ${dueOn}. Call us back at ${CLINIC_PHONE_DISPLAY} to book a time. Thanks!`
  );
}
