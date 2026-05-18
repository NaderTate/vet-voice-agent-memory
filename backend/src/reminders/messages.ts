// Per-job copy. Keeping these in one file so the YT video can show "this is
// what the agent says, this is the SMS fallback" in a single screen.

interface ReminderContext {
  customerFirstName: string;
  petName: string;
  vaccineName: string;
  nextDueIso: string;     // YYYY-MM-DD
  attempt: 1 | 2;
}

function humanizeDate(iso: string): string {
  // "2026-05-19" -> "Tuesday, May 19"
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function buildFirstMessage(ctx: ReminderContext): string {
  const dueOn = humanizeDate(ctx.nextDueIso);
  if (ctx.attempt === 1) {
    return (
      `Hi, this is Brookside Animal Hospital calling for ${ctx.customerFirstName}. ` +
      `I'm calling about ${ctx.petName}'s ${ctx.vaccineName} vaccination, ` +
      `which is due ${dueOn}. Is now a good time to book an appointment?`
    );
  }
  return (
    `Hi, this is Brookside Animal Hospital again, following up about ` +
    `${ctx.petName}'s ${ctx.vaccineName} vaccination due ${dueOn}. ` +
    `Do you have a moment to pick a time to come in?`
  );
}

export function buildSystemPrompt(ctx: ReminderContext): string {
  return (
    `You are Charlotte, a friendly receptionist at Brookside Animal Hospital. ` +
    `You are calling ${ctx.customerFirstName} about their ${ctx.petName}'s ` +
    `${ctx.vaccineName} vaccination, which is due ${humanizeDate(ctx.nextDueIso)}. ` +
    `\n\nYour job: confirm they want to book an appointment, suggest a time ` +
    `during business hours (Mon-Fri 9am-5pm, Sat 9am-1pm), and naturally wrap ` +
    `the call. Keep responses short (1-2 sentences). If they say they can't ` +
    `talk now, politely offer to text them a booking link instead and end the call. ` +
    `If you reach voicemail, say a brief message asking them to call back, ` +
    `then end the call.`
  );
}

export function buildSmsBody(ctx: Omit<ReminderContext, 'attempt'>): string {
  const dueOn = humanizeDate(ctx.nextDueIso);
  return (
    `Hi ${ctx.customerFirstName}, this is Brookside Animal Hospital. ` +
    `We tried calling about ${ctx.petName}'s ${ctx.vaccineName} vaccination ` +
    `due ${dueOn}. Call us back at (555) 123-4567 to book a time. Thanks!`
  );
}
