import { prisma } from '../db.js';
import {
  findCustomerByPhone,
  findPetByName,
  listPetNames,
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

export const NAME = 'book_appointment';
export const AUDIENCES = ['known', 'unknown'] as const; // both — new customers can book after registering

export interface BookAppointmentArgs {
  pet_name: string;
  scheduled_at: string; // ISO 8601 — e.g., "2026-05-22T18:00:00Z" (= 2 PM EDT)
  reason: string;
}

export function definition(publicBaseUrl: string) {
  return {
    type: 'function' as const,
    async: false,
    function: {
      name: NAME,
      description:
        "Book a NEW clinic visit for one of the caller's pets. Use when the caller wants to schedule a visit, recheck, vaccination, or vet exam. Confirm pet name, specific date/time, and reason out loud BEFORE calling this tool. Do NOT call until the caller has agreed to a specific slot. If the requested slot is taken, this tool will return alternative times — propose those to the caller and call again with the new time.",
      parameters: {
        type: 'object' as const,
        properties: {
          pet_name: {
            type: 'string',
            description:
              "The pet's first name as shown in the system context (e.g., 'Bailey', 'Whiskers'). Match the spelling.",
          },
          scheduled_at: {
            type: 'string',
            description:
              "ISO 8601 datetime in UTC. The clinic is in America/New_York. e.g., 2 PM EDT = '2026-05-22T18:00:00Z'. Use today's date from the system prompt to anchor relative dates like 'tomorrow' or 'Friday'.",
          },
          reason: {
            type: 'string',
            description:
              "Brief reason for the visit, plain language. Examples: 'Limping recheck', 'Annual wellness exam', 'Rabies booster', 'Vomiting and lethargy'.",
          },
        },
        required: ['pet_name', 'scheduled_at', 'reason'],
      },
    },
    server: { url: `${publicBaseUrl}/api/vapi/tool-call` },
    messages: [{ type: 'request-start', content: 'One moment — let me get that on the calendar.' }],
  };
}

export async function handler(callerPhoneRaw: string, args: BookAppointmentArgs): Promise<string> {
  const customer = await findCustomerByPhone(callerPhoneRaw);
  if (!customer) {
    return `I don't see this number on file. Let's register you first — could you give me your name?`;
  }

  const pet = await findPetByName(customer.id, args.pet_name);
  if (!pet) {
    const allPets = await listPetNames(customer.id);
    return allPets.length > 0
      ? `I don't see a pet named "${args.pet_name}" on your account. The pets I have on file are: ${allPets.join(', ')}. Which one?`
      : `I don't have any pets on file for you yet. Want me to register a new patient?`;
  }

  const scheduledAt = parseScheduledAt(args.scheduled_at);
  if (!scheduledAt) {
    return `I couldn't parse "${args.scheduled_at}" as a date — I need an ISO 8601 timestamp. Could you confirm the day and time again?`;
  }
  if (isInThePast(scheduledAt)) {
    return `That time is in the past. Could you give me a date and time in the future?`;
  }

  // Server-side clinic-hours gate. The system prompt also tells the LLM the hours,
  // but we don't trust it — any time outside hours is rejected here regardless.
  if (!isWithinClinicHours(scheduledAt)) {
    const alternatives = await findAlternativeSlots(scheduledAt, 3);
    return `That time is outside clinic hours (${describeClinicHours()}). The next openings I'd suggest are ${describeAlternatives(alternatives)}. Which one works for you?`;
  }

  const conflict = await findConflict(scheduledAt);
  if (conflict) {
    const alternatives = await findAlternativeSlots(scheduledAt, 3);
    const dateStr = formatDateInClinicTz(scheduledAt);
    const timeStr = formatTimeInClinicTz(scheduledAt);
    return `That slot — ${dateStr} at ${timeStr} — is already booked. The next openings I'd suggest are ${describeAlternatives(alternatives)}. Which one works for you?`;
  }

  const created = await prisma.appointments.create({
    data: {
      pet_id: pet.id,
      scheduled_at: scheduledAt,
      reason: args.reason,
      status: 'scheduled',
    },
    select: { id: true },
  });

  console.log(
    `[tools/book_appointment] booked appt #${created.id} for ${customer.name}'s ${pet.name} at ${scheduledAt.toISOString()} — "${args.reason}"`,
  );

  return `Done — ${pet.name} is on the calendar for ${formatDateInClinicTz(scheduledAt)} at ${formatTimeInClinicTz(scheduledAt)}. Confirmation number ${created.id}. We'll send a reminder the day before.`;
}
