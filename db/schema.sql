-- Brookside Animal Hospital — vet voice-agent demo schema
-- Drops + recreates so re-running the seed is idempotent.

DROP TABLE IF EXISTS reminder_jobs CASCADE;
DROP TABLE IF EXISTS appointments CASCADE;
DROP TABLE IF EXISTS visits CASCADE;
DROP TABLE IF EXISTS vaccinations CASCADE;
DROP TABLE IF EXISTS medications CASCADE;
DROP TABLE IF EXISTS pets CASCADE;
DROP TABLE IF EXISTS customers CASCADE;

CREATE TABLE customers (
  id SERIAL PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_customers_phone ON customers(phone);

CREATE TABLE pets (
  id SERIAL PRIMARY KEY,
  customer_id INT REFERENCES customers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  species TEXT NOT NULL,
  breed TEXT,
  date_of_birth DATE,
  weight_lbs NUMERIC(5, 2),
  notes TEXT
);

CREATE INDEX idx_pets_customer_id ON pets(customer_id);

CREATE TABLE medications (
  id SERIAL PRIMARY KEY,
  pet_id INT REFERENCES pets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  dosage TEXT,
  frequency TEXT,
  start_date DATE,
  end_date DATE,
  active BOOLEAN DEFAULT TRUE
);

CREATE INDEX idx_medications_pet_id ON medications(pet_id);

CREATE TABLE vaccinations (
  id SERIAL PRIMARY KEY,
  pet_id INT REFERENCES pets(id) ON DELETE CASCADE,
  vaccine_name TEXT NOT NULL,
  last_administered DATE,
  next_due DATE,
  status TEXT DEFAULT 'up_to_date'
);

CREATE INDEX idx_vaccinations_pet_id ON vaccinations(pet_id);

CREATE TABLE visits (
  id SERIAL PRIMARY KEY,
  pet_id INT REFERENCES pets(id) ON DELETE CASCADE,
  visit_date DATE NOT NULL,
  reason TEXT,
  diagnosis TEXT,
  notes TEXT,
  vet_name TEXT
);

CREATE INDEX idx_visits_pet_id ON visits(pet_id);

CREATE TABLE appointments (
  id SERIAL PRIMARY KEY,
  pet_id INT REFERENCES pets(id) ON DELETE CASCADE,
  scheduled_at TIMESTAMPTZ NOT NULL,
  reason TEXT,
  status TEXT DEFAULT 'scheduled'
);

CREATE INDEX idx_appointments_pet_id ON appointments(pet_id);

-- ─── Part 2: outbound vaccine-reminder pipeline ──────────────────────────
-- One row per vaccination we're going to call about. We track call attempts
-- + Vapi call_id so the end-of-call webhook can locate the right job and
-- decide whether to enqueue a retry / SMS fallback.
--
-- status values (kept in sync with src/reminders/status.ts REMINDER_STATUS):
--   pending           — row created, call-attempt-1 enqueued
--   call_1_placed     — call-attempt-1 placed via Vapi, awaiting end-of-call webhook
--   call_1_no_answer  — Vapi reported no-answer reason; call-attempt-2 enqueued
--   call_2_placed     — call-attempt-2 placed
--   call_2_no_answer  — second no-answer; send-sms enqueued
--   sms_sent          — fallback SMS sent via Twilio
--   human_reached     — a human picked up; we did NOT verify they booked
--   failed            — terminal error
CREATE TABLE reminder_jobs (
  id SERIAL PRIMARY KEY,
  vaccination_id INT NOT NULL UNIQUE REFERENCES vaccinations(id) ON DELETE CASCADE,
  customer_id INT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  pet_id INT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  attempt_count INT NOT NULL DEFAULT 0,
  last_call_id TEXT,             -- Vapi call id (most recent placement)
  last_call_status TEXT,         -- Vapi endedReason or 'placed'
  last_sms_sid TEXT,             -- Twilio message SID if SMS fallback fired
  scheduled_for TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_reminder_jobs_vaccination ON reminder_jobs(vaccination_id);
CREATE INDEX idx_reminder_jobs_status ON reminder_jobs(status);
CREATE INDEX idx_reminder_jobs_last_call_id ON reminder_jobs(last_call_id);
