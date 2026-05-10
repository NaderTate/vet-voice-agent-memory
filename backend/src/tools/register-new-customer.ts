import { prisma } from '../db.js';
import { normalizePhone } from '../lookup.js';

export const NAME = 'register_new_customer';
export const AUDIENCES = ['unknown'] as const; // only meaningful when caller's phone isn't already on file

export interface RegisterNewCustomerArgs {
  name: string; // full name as the caller said it
  pet_name: string; // pet's first name
  pet_species: string; // 'dog', 'cat', 'rabbit', etc.
  pet_breed?: string; // optional, only if the caller mentioned it
}

export function definition(publicBaseUrl: string) {
  return {
    type: 'function' as const,
    async: false,
    function: {
      name: NAME,
      description:
        "Register a NEW customer who isn't in our system yet. Use this when the caller is a new patient — typically right before booking their first visit. You need: caller's full name, pet's name, pet's species. Pet breed is optional. Confirm the details with the caller out loud BEFORE calling this tool. After this tool returns success, you can immediately call book_appointment for the same pet.",
      parameters: {
        type: 'object' as const,
        properties: {
          name: {
            type: 'string',
            description: "The caller's full name (e.g., 'Jordan Patel').",
          },
          pet_name: {
            type: 'string',
            description: "The pet's first name (e.g., 'Max', 'Luna').",
          },
          pet_species: {
            type: 'string',
            description:
              "The pet's species in lowercase, plain English: 'dog', 'cat', 'rabbit', 'bird', etc.",
          },
          pet_breed: {
            type: 'string',
            description:
              "Optional. The pet's breed if the caller mentioned it (e.g., 'Golden Retriever', 'Domestic Shorthair'). Omit if not mentioned — do not invent.",
          },
        },
        required: ['name', 'pet_name', 'pet_species'],
      },
    },
    server: { url: `${publicBaseUrl}/api/vapi/tool-call` },
    messages: [
      { type: 'request-start', content: 'Got it — let me set you up real quick.' },
    ],
  };
}

export async function handler(
  callerPhoneRaw: string,
  args: RegisterNewCustomerArgs
): Promise<string> {
  const phone = normalizePhone(callerPhoneRaw);

  // Idempotency: if this phone is already registered, don't create a duplicate.
  const existing = await prisma.customers.findUnique({
    where: { phone },
    select: { id: true, name: true },
  });
  if (existing) {
    return `Looks like you're already on file with us as ${existing.name}. What can I help with today?`;
  }

  // Light input sanity-check — the LLM is mostly reliable but trust nothing.
  // Cap each string at 100 chars to defend against pathological transcripts
  // (e.g., the model "completes" a half-heard sentence into a 2 KB string).
  const cap = (s: string | undefined, max = 100) =>
    (s ?? '').trim().slice(0, max);
  const name = cap(args.name);
  const petName = cap(args.pet_name);
  const petSpecies = cap(args.pet_species).toLowerCase();
  const petBreed = args.pet_breed ? cap(args.pet_breed) : null;
  if (!name || !petName || !petSpecies) {
    return `I'm missing a couple of details — could you tell me your full name, your pet's name, and what kind of pet (dog, cat, etc.)?`;
  }

  // Atomic create: customer + nested pet. Prisma issues a single transaction
  // under the hood, so we never leave a customer record without a pet.
  const customer = await prisma.customers.create({
    data: {
      phone,
      name,
      pets: {
        create: {
          name: petName,
          species: petSpecies,
          breed: petBreed,
        },
      },
    },
    select: { id: true },
  });

  console.log(
    `[tools/register_new_customer] registered ${phone} as "${name}" with ${petSpecies} "${petName}" (customer #${customer.id})`
  );

  const firstName = name.split(' ')[0];
  return `Great, ${firstName} — you're all set. ${petName} is on file. Want me to book a visit?`;
}
