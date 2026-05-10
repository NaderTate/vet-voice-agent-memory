import type { Pet, UpcomingAppointment } from '../lookup.js';
import { CLINIC_TIMEZONE, formatDateTimeInClinicTz } from '../tools/shared.js';

export function petLine(pet: Pet): string {
  const meds =
    pet.medications.length > 0
      ? `Active meds: ${pet.medications
          .map((m) => `${m.name} ${m.dosage ?? ''} ${m.frequency ?? ''}`.trim())
          .join('; ')}`
      : 'No active meds';
  const vaccs =
    pet.vaccinations.length > 0
      ? `Vaccinations: ${pet.vaccinations
          .map((v) => `${v.vaccine_name} due ${v.next_due} (${v.status})`)
          .join('; ')}`
      : 'No vaccination data';
  const visits =
    pet.recent_visits.length > 0
      ? `Recent visits: ${pet.recent_visits
          .map((v) => `${v.visit_date} — ${v.reason}: ${v.diagnosis}`)
          .join('; ')}`
      : 'No recent visits';
  const breedAge = `${pet.species}${pet.breed ? `, ${pet.breed}` : ''}${pet.age_years != null ? `, ${pet.age_years} yrs` : ''}`;
  return `**${pet.name}** (${breedAge})\n  - ${meds}\n  - ${vaccs}\n  - ${visits}`;
}

export function appointmentLine(appt: UpcomingAppointment): string {
  const at = new Date(appt.scheduled_at);
  return `  - #${appt.id}  ${appt.pet_name}  —  ${formatDateTimeInClinicTz(at)}  —  ${appt.reason ?? '(no reason)'}`;
}

export function buildDateAnchor(): string {
  const now = Date.now();
  const lines: string[] = [];
  for (let offset = 0; offset <= 13; offset++) {
    const d = new Date(now + offset * 24 * 3600_000);
    const weekday = d.toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: CLINIC_TIMEZONE,
    });
    // 'en-CA' returns YYYY-MM-DD format directly.
    const dateStr = d.toLocaleDateString('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: CLINIC_TIMEZONE,
    });
    let label = '';
    if (offset === 0) label = '  ← today';
    else if (offset === 1) label = '  ← tomorrow';
    const closed = weekday === 'Sunday' ? '  (CLOSED)' : '';
    lines.push(`  ${dateStr}  ${weekday.padEnd(10)}${closed}${label}`);
  }
  return lines.join('\n');
}

export function todayInClinicTz(): { iso: string; human: string } {
  const now = new Date();
  return {
    iso: now.toISOString(),
    human: now.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: CLINIC_TIMEZONE,
    }),
  };
}
