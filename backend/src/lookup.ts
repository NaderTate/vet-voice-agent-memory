import { prisma } from './db.js';

export interface Medication {
  name: string;
  dosage: string | null;
  frequency: string | null;
}

export interface Vaccination {
  vaccine_name: string;
  next_due: string;
  status: string;
}

export interface Visit {
  visit_date: string;
  reason: string | null;
  diagnosis: string | null;
}

export interface Pet {
  id: number;
  name: string;
  species: string;
  breed: string | null;
  age_years: number | null;
  medications: Medication[];
  vaccinations: Vaccination[];
  recent_visits: Visit[];
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
}

export interface UpcomingAppointment {
  id: number;
  pet_name: string;
  scheduled_at: string; // ISO 8601 with offset
  reason: string | null;
}

export interface CallerContext {
  customer: Customer;
  pets: Pet[];
  upcoming_appointments: UpcomingAppointment[];
}

// Normalize phone numbers to E.164. Demo assumes US for raw 10-digit input.
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return raw.startsWith('+') ? raw : `+${digits}`;
}

function yearsBetween(from: Date, to: Date): number {
  let years = to.getFullYear() - from.getFullYear();
  const m = to.getMonth() - from.getMonth();
  if (m < 0 || (m === 0 && to.getDate() < from.getDate())) years--;
  return years;
}

export function isoDate(d: Date | null): string {
  if (!d) return '';
  return d.toISOString().slice(0, 10);
}

export async function lookupCaller(rawPhone: string): Promise<CallerContext | null> {
  const phone = normalizePhone(rawPhone);

  const customer = await prisma.customers.findUnique({
    where: { phone },
    include: {
      pets: {
        include: {
          medications: { where: { active: true } },
          vaccinations: { orderBy: { next_due: 'asc' } },
          visits: { orderBy: { visit_date: 'desc' }, take: 3 },
        },
      },
    },
  });

  if (!customer) return null;

  const now = new Date();
  const pets: Pet[] = customer.pets.map((p) => ({
    id: p.id,
    name: p.name,
    species: p.species,
    breed: p.breed,
    age_years: p.date_of_birth ? yearsBetween(p.date_of_birth, now) : null,
    medications: p.medications.map((m) => ({
      name: m.name,
      dosage: m.dosage,
      frequency: m.frequency,
    })),
    vaccinations: p.vaccinations.map((v) => ({
      vaccine_name: v.vaccine_name,
      next_due: isoDate(v.next_due),
      status: v.status ?? '',
    })),
    recent_visits: p.visits.map((v) => ({
      visit_date: isoDate(v.visit_date),
      reason: v.reason,
      diagnosis: v.diagnosis,
    })),
  }));

  const upcomingRows = await prisma.appointments.findMany({
    where: {
      status: 'scheduled',
      scheduled_at: { gte: now },
      pets: { customer_id: customer.id },
    },
    orderBy: { scheduled_at: 'asc' },
    include: { pets: { select: { name: true } } },
  });

  const upcoming_appointments: UpcomingAppointment[] = upcomingRows.map((a) => ({
    id: a.id,
    pet_name: a.pets?.name ?? '',
    scheduled_at: a.scheduled_at.toISOString(),
    reason: a.reason,
  }));

  return {
    customer: { id: customer.id, name: customer.name, phone: customer.phone },
    pets,
    upcoming_appointments,
  };
}
