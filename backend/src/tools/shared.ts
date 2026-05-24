import { prisma } from '../db.js';
import { normalizePhone } from '../lookup.js';

// Clinic operates in Eastern Time. Used for all human-readable date/time formatting.
export const CLINIC_TIMEZONE = 'America/New_York';

// Slot length used for conflict-checking. Two appointments closer than this collide.
export const SLOT_MINUTES = 30;

// ─── Format helpers ──────────────────────────────────────────────────

export function formatDateInClinicTz(d: Date): string {
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: CLINIC_TIMEZONE,
  });
}

// For Prisma `@db.Date` columns (e.g. vaccinations.next_due). Postgres DATE
// has no time, but Prisma surfaces it as UTC-midnight on the calendar day.
// Formatting that instant in CLINIC_TIMEZONE would shift back to the previous
// day, so we read the UTC parts and render the date as-stored.
export function formatCalendarDate(d: Date): string {
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatTimeInClinicTz(d: Date): string {
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: CLINIC_TIMEZONE,
  });
}

export function formatDateTimeInClinicTz(d: Date): string {
  return `${formatDateInClinicTz(d)} at ${formatTimeInClinicTz(d)}`;
}

// ─── Validation helpers ──────────────────────────────────────────────

// Strict ISO 8601 with explicit offset (Z or ±HH:MM). Rejects bare years like "2026"
// and locale-ambiguous strings that `new Date()` would happily coerce.
const ISO_8601_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

export function parseScheduledAt(raw: string): Date | null {
  if (typeof raw !== 'string' || !ISO_8601_REGEX.test(raw)) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function isInThePast(d: Date, graceMinutes = 5): boolean {
  return d.getTime() < Date.now() - graceMinutes * 60_000;
}

// ─── Clinic hours (in CLINIC_TIMEZONE) ───────────────────────────────
// Mon–Fri 8 AM – 6 PM, Sat 9 AM – 1 PM, Sun closed.
// Server-side gate so the LLM can't book outside hours even if it tries.

interface ClinicMoment {
  weekday: 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';
  hour: number; // 0-23 in clinic local time
  minute: number;
}

function partsInClinicTz(d: Date): ClinicMoment {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: CLINIC_TIMEZONE,
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });
  const parts = fmt.formatToParts(d);
  const weekday = parts.find((p) => p.type === 'weekday')?.value as ClinicMoment['weekday'];
  const hourRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  // Some locales return "24" for midnight; normalize.
  const hour = hourRaw === 24 ? 0 : hourRaw;
  return { weekday, hour, minute };
}

export function isWithinClinicHours(d: Date): boolean {
  const { weekday, hour, minute } = partsInClinicTz(d);
  const minutesFromMidnight = hour * 60 + minute;
  if (weekday === 'Sun') return false;
  if (weekday === 'Sat') return minutesFromMidnight >= 9 * 60 && minutesFromMidnight < 13 * 60;
  // Mon–Fri
  return minutesFromMidnight >= 8 * 60 && minutesFromMidnight < 18 * 60;
}

export function describeClinicHours(): string {
  return 'weekdays 8 AM – 6 PM, Saturday 9 AM – 1 PM, closed Sunday';
}

// ─── Ownership / lookup ──────────────────────────────────────────────

export async function findCustomerByPhone(callerPhoneRaw: string) {
  const phone = normalizePhone(callerPhoneRaw);
  return prisma.customers.findUnique({
    where: { phone },
    select: { id: true, name: true, phone: true },
  });
}

export async function findPetByName(customerId: number, petName: string) {
  return prisma.pets.findFirst({
    where: {
      customer_id: customerId,
      name: { equals: petName, mode: 'insensitive' },
    },
    select: { id: true, name: true },
  });
}

export async function listPetNames(customerId: number): Promise<string[]> {
  const pets = await prisma.pets.findMany({
    where: { customer_id: customerId },
    select: { name: true },
  });
  return pets.map((p) => p.name);
}

/**
 * Look up an appointment AND verify it belongs to the caller's pets.
 * Returns null if the appointment doesn't exist or isn't theirs — the security boundary.
 * The phone match is the load-bearing constraint: we walk pets→customers and require
 * the caller's phone matches, so a hallucinated confirmation_id from another customer
 * can never resolve.
 */
export async function findOwnedAppointment(callerPhoneRaw: string, confirmationId: number) {
  const phone = normalizePhone(callerPhoneRaw);
  const appt = await prisma.appointments.findFirst({
    where: {
      id: confirmationId,
      pets: { customers: { phone } },
    },
    include: { pets: { select: { id: true, name: true } } },
  });
  if (!appt || !appt.pets) return null;
  return {
    id: appt.id,
    pet_id: appt.pets.id,
    pet_name: appt.pets.name,
    scheduled_at: appt.scheduled_at.toISOString(),
    reason: appt.reason,
    status: appt.status ?? 'scheduled',
  };
}

// ─── Conflict checking ───────────────────────────────────────────────

interface Conflict {
  id: number;
}

/**
 * Returns the conflicting appointment if `at` is within SLOT_MINUTES of an existing
 * scheduled appointment (any pet, any customer — clinic has one vet at a time for the demo).
 * `excludeId` lets reschedule_appointment ignore the appointment being moved.
 *
 * Boundary: open interval (T-SLOT, T+SLOT). Back-to-back at exactly +SLOT is allowed
 * — that's the right behavior for a 30-min-slot clinic.
 */
export async function findConflict(at: Date, excludeId: number | null = null): Promise<Conflict | null> {
  const from = new Date(at.getTime() - SLOT_MINUTES * 60_000);
  const to = new Date(at.getTime() + SLOT_MINUTES * 60_000);

  return prisma.appointments.findFirst({
    where: {
      status: 'scheduled',
      scheduled_at: { gt: from, lt: to },
      ...(excludeId != null ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
}

/**
 * Find up to `count` 30-min slots that are (a) not booked and (b) within clinic hours,
 * walking forward from `after` for up to `horizonHours`. If the same day is exhausted,
 * keep walking — `isWithinClinicHours` filters by weekday + hour-of-day so Sundays and
 * after-hours candidates are skipped automatically.
 */
export async function findAlternativeSlots(after: Date, count = 3): Promise<Date[]> {
  const horizonHours = 48; // up to 2 days forward — enough to span weekends
  const to = new Date(after.getTime() + horizonHours * 3600_000);

  const booked = await prisma.appointments.findMany({
    where: {
      status: 'scheduled',
      scheduled_at: { gte: after, lte: to },
    },
    select: { scheduled_at: true },
  });

  const bookedTimes = booked.map((r) => r.scheduled_at.getTime());

  const slots: Date[] = [];
  const totalCandidates = horizonHours * 2; // 30-min increments
  for (let i = 1; i <= totalCandidates && slots.length < count; i++) {
    const candidate = new Date(after.getTime() + i * SLOT_MINUTES * 60_000);

    if (!isWithinClinicHours(candidate)) continue;

    // Reject if within strictly less than SLOT_MINUTES of any booked slot
    // (so back-to-back at exactly +30m is allowed — matches findConflict semantics).
    let conflicts = false;
    for (const t of bookedTimes) {
      if (Math.abs(candidate.getTime() - t) < SLOT_MINUTES * 60_000) {
        conflicts = true;
        break;
      }
    }
    if (!conflicts) slots.push(candidate);
  }
  return slots;
}

export function describeAlternatives(slots: Date[]): string {
  if (slots.length === 0) return 'no immediate openings — possibly try the next morning';

  // Include date with every alternative — without it the LLM defaults to "tomorrow"
  // and gets stuck if tomorrow happens to be a closed day (Sunday).
  // When all alternatives fall on the same date, collapse the date prefix once
  // for readability ("Monday, May 11 at 8:00 AM, 8:30 AM, or 9:00 AM").
  const dates = slots.map((d) => formatDateInClinicTz(d));
  const allSameDate = dates.every((d) => d === dates[0]);

  if (allSameDate) {
    const date = dates[0];
    const times = slots.map((d) => formatTimeInClinicTz(d));
    if (times.length === 1) return `${date} at ${times[0]}`;
    if (times.length === 2) return `${date} at ${times[0]} or ${times[1]}`;
    return `${date} at ${times[0]}, ${times[1]}, or ${times[2]}`;
  }

  // Mixed dates — repeat date+time per slot so the LLM can't lose context.
  const formatted = slots.map(
    (d) => `${formatDateInClinicTz(d)} at ${formatTimeInClinicTz(d)}`
  );
  if (formatted.length === 1) return formatted[0];
  if (formatted.length === 2) return `${formatted[0]} or ${formatted[1]}`;
  return `${formatted[0]}, ${formatted[1]}, or ${formatted[2]}`;
}
