-- Seed data — 4 customers (with rich, demo-ready context) + 5 pets across them.
-- Phones in E.164 format. Replace these with your actual test numbers if needed,
-- BUT remember: Vapi's customer.number arrives in E.164 — match exactly.

TRUNCATE customers RESTART IDENTITY CASCADE;

INSERT INTO customers (phone, name, email) VALUES
  ('+15551001001', 'Sarah Chen',       'sarah.chen@example.com'),
  ('+15551002002', 'Marcus Johnson',   'marcus.j@example.com'),
  ('+15551003003', 'Linda Rodriguez',  'linda.r@example.com'),
  ('+15551004004', 'Ahmed Hassan',     'ahmed.h@example.com');

-- ─── Sarah Chen → Bailey (golden retriever, 8 yrs) ───
-- The headline demo persona. Recent visit, active medication, upcoming vaccination.
INSERT INTO pets (customer_id, name, species, breed, date_of_birth, weight_lbs, notes) VALUES
  (1, 'Bailey', 'dog', 'Golden Retriever', '2018-03-15', 68.5,
   'Mild hip dysplasia. Friendly with other dogs. Hates car rides.');

INSERT INTO medications (pet_id, name, dosage, frequency, start_date, active) VALUES
  (1, 'Carprofen', '75mg', 'twice daily', CURRENT_DATE - INTERVAL '14 days', TRUE);

INSERT INTO vaccinations (pet_id, vaccine_name, last_administered, next_due, status) VALUES
  (1, 'Rabies',     CURRENT_DATE - INTERVAL '11 months', CURRENT_DATE + INTERVAL '14 days', 'due_soon'),
  (1, 'Bordetella', CURRENT_DATE - INTERVAL '6 months',  CURRENT_DATE + INTERVAL '6 months', 'up_to_date'),
  (1, 'DHPP',       CURRENT_DATE - INTERVAL '8 months',  CURRENT_DATE + INTERVAL '4 months', 'up_to_date');

INSERT INTO visits (pet_id, visit_date, reason, diagnosis, notes, vet_name) VALUES
  (1, CURRENT_DATE - INTERVAL '5 days',
      'Limping on left hind leg',
      'Hip dysplasia, mild',
      'Started Carprofen 75mg twice daily. Recheck in 4 weeks.',
      'Dr. Patel'),
  (1, CURRENT_DATE - INTERVAL '6 months',
      'Annual wellness exam',
      'Healthy, mild dental tartar',
      'Recommend dental cleaning at next visit.',
      'Dr. Patel');

-- ─── Marcus Johnson → Whiskers (cat, 4 yrs) + Mochi (cat, 2 yrs) ───
-- Multi-pet household — agent handles "which pet?" disambiguation.
INSERT INTO pets (customer_id, name, species, breed, date_of_birth, weight_lbs, notes) VALUES
  (2, 'Whiskers', 'cat', 'Domestic Shorthair', '2022-06-10', 11.2,
   'Indoor only. Anxious at the vet — bring the towel.'),
  (2, 'Mochi',    'cat', 'Ragdoll',             '2024-01-22', 8.8,
   'Very social. Loves treats. Watch for hairballs.');

INSERT INTO vaccinations (pet_id, vaccine_name, last_administered, next_due, status) VALUES
  (2, 'FVRCP',             CURRENT_DATE - INTERVAL '4 months',  CURRENT_DATE + INTERVAL '8 months', 'up_to_date'),
  (2, 'Rabies',            CURRENT_DATE - INTERVAL '3 months',  CURRENT_DATE + INTERVAL '9 months', 'up_to_date'),
  (3, 'FVRCP',             CURRENT_DATE - INTERVAL '6 months',  CURRENT_DATE + INTERVAL '6 months', 'up_to_date'),
  (3, 'Distemper booster', CURRENT_DATE - INTERVAL '13 months', CURRENT_DATE - INTERVAL '5 days',   'overdue');

INSERT INTO visits (pet_id, visit_date, reason, diagnosis, notes, vet_name) VALUES
  (2, CURRENT_DATE - INTERVAL '21 days',
      'Dental cleaning',
      'Routine — minor tartar removal',
      'No extractions needed. Fasting protocol followed.',
      'Dr. Singh'),
  (3, CURRENT_DATE - INTERVAL '13 months',
      'Kitten vaccination series',
      'Healthy',
      'Completed primary FVRCP + Rabies + Distemper series.',
      'Dr. Singh');

-- ─── Linda Rodriguez → Bandit (Lab mix, 12 yrs senior) ───
-- High-touch senior pet. Multiple medications, recent visit, complex case.
INSERT INTO pets (customer_id, name, species, breed, date_of_birth, weight_lbs, notes) VALUES
  (3, 'Bandit', 'dog', 'Labrador mix', '2014-08-30', 55.0,
   'Senior. Hypothyroidism, well-managed. Mild arthritis.');

INSERT INTO medications (pet_id, name, dosage, frequency, start_date, active) VALUES
  (4, 'Levothyroxine', '0.6mg',  'once daily', CURRENT_DATE - INTERVAL '8 months',  TRUE),
  (4, 'Cosequin DS',   '1 chew', 'once daily', CURRENT_DATE - INTERVAL '12 months', TRUE);

INSERT INTO vaccinations (pet_id, vaccine_name, last_administered, next_due, status) VALUES
  (4, 'Rabies', CURRENT_DATE - INTERVAL '11 months', CURRENT_DATE + INTERVAL '30 days', 'due_soon'),
  (4, 'DHPP',   CURRENT_DATE - INTERVAL '9 months',  CURRENT_DATE + INTERVAL '3 months', 'up_to_date');

INSERT INTO visits (pet_id, visit_date, reason, diagnosis, notes, vet_name) VALUES
  (4, CURRENT_DATE - INTERVAL '1 day',
      'Thyroid recheck',
      'Hypothyroidism — well controlled',
      'Increased Levothyroxine from 0.5mg to 0.6mg based on T4 results. Recheck T4 in 6 weeks.',
      'Dr. Patel'),
  (4, CURRENT_DATE - INTERVAL '4 months',
      'Limping on right front',
      'Mild arthritis flare',
      'Started Cosequin DS supplement. Improved with rest.',
      'Dr. Patel');

-- ─── Ahmed Hassan → Pickle (Holland Lop rabbit, 3 yrs) ───
-- Less common species + has an upcoming appointment in the DB.
INSERT INTO pets (customer_id, name, species, breed, date_of_birth, weight_lbs, notes) VALUES
  (4, 'Pickle', 'rabbit', 'Holland Lop', '2023-04-05', 4.2,
   'Recently spayed. Eats well. Prefers cilantro to lettuce.');

INSERT INTO medications (pet_id, name, dosage, frequency, start_date, end_date, active) VALUES
  (5, 'Meloxicam', '0.3mg', 'once daily',
      CURRENT_DATE - INTERVAL '10 days',
      CURRENT_DATE + INTERVAL '4 days',
      TRUE);

INSERT INTO visits (pet_id, visit_date, reason, diagnosis, notes, vet_name) VALUES
  (5, CURRENT_DATE - INTERVAL '10 days',
      'Spay surgery',
      'Routine spay — successful',
      'Sutures dissolving. Started Meloxicam 0.3mg daily for 14 days. Recheck in 2 weeks.',
      'Dr. Singh');

INSERT INTO appointments (pet_id, scheduled_at, reason, status) VALUES
  (5, NOW() + INTERVAL '4 days' + INTERVAL '10 hours',
      'Post-spay recheck',
      'scheduled');
