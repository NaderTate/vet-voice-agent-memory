-- Brookside Animal Hospital — vet voice-agent demo schema
-- Drops + recreates so re-running the seed is idempotent.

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
