import { prisma } from '../db.js';
import {
  findOwnedAppointment,
  parseScheduledAt,
  isInThePast,
  isWithinClinicHours,
  describeClinicHours,
  findConflict,
  findAlternativeSlots,
  describeAlternatives,
  formatDateInClinicTz,
  formatTimeInClinicTz,
} from './shared.js';

export const NAME = 'reschedule_appointment';
export const AUDIENCES = ['known'] as const; // unknown callers don't have confirmation IDs to act on

export interface RescheduleAppointmentArgs {
  confirmation_id: number;  
  new_scheduled_at: string; // ISO 8601
}

export function definition(publicBaseUrl: string) {
  return {
    type: 'function' as const,
    async: false,
    function: {
      name: NAME,
      description:
        "Move an existing scheduled appointment to a new date/time. Use when the caller asks to reschedule, push back, move up, or change the time of an existing visit. The `confirmation_id` MUST come from the 'Upcoming appointments' list in your system prompt — do NOT make up IDs. Confirm the pet, the current time, and the new time with the caller BEFORE calling. If the new slot conflicts, the tool returns alternatives.",
      parameters: {
        type: 'object' as const,
        properties: {
          confirmation_id: {
            type: 'number',
            description:
              "The appointment ID. Look this up in the 'Upcoming appointments' list in your system prompt — match against pet name + current scheduled time.",
          },
          new_scheduled_at: {
            type: 'string',
            description:
              "New ISO 8601 datetime in UTC. Clinic is in America/New_York. e.g., 3 PM EDT = '2026-05-22T19:00:00Z'.",
          },
        },
        required: ['confirmation_id', 'new_scheduled_at'],
      },
    },
    server: { url: `${publicBaseUrl}/api/vapi/tool-call` },
    messages: [
      { type: 'request-start', content: 'Let me move that for you.' },
    ],
  };
}

export async function handler(
  callerPhoneRaw: string,
  args: RescheduleAppointmentArgs
): Promise<string> {
  const existing = await findOwnedAppointment(callerPhoneRaw, args.confirmation_id);
  if (!existing) {
    return `I don't see appointment #${args.confirmation_id} on your account. Could you double-check the confirmation number?`;
  }
  if (existing.status !== 'scheduled') {
    return `That appointment was already ${existing.status}. Want me to book a fresh visit instead?`;
  }

  const newAt = parseScheduledAt(args.new_scheduled_at);
  if (!newAt) {
    return `I couldn't parse "${args.new_scheduled_at}" as a date — I need an ISO 8601 timestamp. Could you confirm the new day and time?`;
  }
  if (isInThePast(newAt)) {
    return `That new time is in the past. Could you pick a future slot?`;
  }

  if (!isWithinClinicHours(newAt)) {
    const alternatives = await findAlternativeSlots(newAt, 3);
    return `That time is outside clinic hours (${describeClinicHours()}). The next openings I'd suggest are ${describeAlternatives(alternatives)}. Which one works for you?`;
  }

  const oldAt = new Date(existing.scheduled_at);
  if (Math.abs(newAt.getTime() - oldAt.getTime()) < 60_000) {
    return `${existing.pet_name} is already scheduled for ${formatDateInClinicTz(oldAt)} at ${formatTimeInClinicTz(oldAt)} — that's the same time.`;
  }

  // Conflict check — exclude THIS appointment so moving 2:00 → 2:30 doesn't conflict with itself
  const conflict = await findConflict(newAt, existing.id);
  if (conflict) {
    const alternatives = await findAlternativeSlots(newAt, 3);
    const dateStr = formatDateInClinicTz(newAt);
    const timeStr = formatTimeInClinicTz(newAt);
    return `${dateStr} at ${timeStr} is already booked. The next openings are ${describeAlternatives(alternatives)}. Which one works?`;
  }

  await prisma.appointments.update({
    where: { id: existing.id },
    data: { scheduled_at: newAt },
  });

  console.log(
    `[tools/reschedule_appointment] moved appt #${existing.id} for ${existing.pet_name}: ${existing.scheduled_at} → ${newAt.toISOString()}`
  );

  return `Done — ${existing.pet_name}'s appointment is now ${formatDateInClinicTz(newAt)} at ${formatTimeInClinicTz(newAt)}. Confirmation number is still ${existing.id}.`;
}
