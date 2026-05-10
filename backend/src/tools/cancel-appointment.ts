import { prisma } from '../db.js';
import {
  findOwnedAppointment,
  formatDateInClinicTz,
  formatTimeInClinicTz,
} from './shared.js';

export const NAME = 'cancel_appointment';
export const AUDIENCES = ['known'] as const;

export interface CancelAppointmentArgs {
  confirmation_id: number;
}

export function definition(publicBaseUrl: string) {
  return {
    type: 'function' as const,
    async: false,
    function: {
      name: NAME,
      description:
        "Cancel an existing scheduled appointment. Use when the caller asks to cancel, skip, or call off a visit. The `confirmation_id` MUST come from the 'Upcoming appointments' list in your system prompt. Confirm with the caller BEFORE calling — make sure they actually want to cancel and not reschedule. The cancellation is soft (sets status='cancelled') — the row stays for records.",
      parameters: {
        type: 'object' as const,
        properties: {
          confirmation_id: {
            type: 'number',
            description:
              "The appointment ID. Look this up in the 'Upcoming appointments' list — match against pet name + scheduled time the caller is referring to.",
          },
        },
        required: ['confirmation_id'],
      },
    },
    server: { url: `${publicBaseUrl}/api/vapi/tool-call` },
    messages: [
      { type: 'request-start', content: 'Cancelling that for you now.' },
    ],
  };
}

export async function handler(
  callerPhoneRaw: string,
  args: CancelAppointmentArgs
): Promise<string> {
  const existing = await findOwnedAppointment(callerPhoneRaw, args.confirmation_id);
  if (!existing) {
    return `I don't see appointment #${args.confirmation_id} on your account. Could you double-check the confirmation number?`;
  }
  if (existing.status === 'cancelled') {
    return `Appointment #${existing.id} for ${existing.pet_name} was already cancelled.`;
  }
  if (existing.status === 'completed') {
    return `That appointment for ${existing.pet_name} has already happened — nothing to cancel.`;
  }

  await prisma.appointments.update({
    where: { id: existing.id },
    data: { status: 'cancelled' },
  });

  console.log(
    `[tools/cancel_appointment] cancelled appt #${existing.id} for ${existing.pet_name} (was ${existing.scheduled_at})`
  );

  const at = new Date(existing.scheduled_at);
  return `Cancelled — ${existing.pet_name}'s appointment on ${formatDateInClinicTz(at)} at ${formatTimeInClinicTz(at)} has been removed from the calendar. Anything else I can help with?`;
}
