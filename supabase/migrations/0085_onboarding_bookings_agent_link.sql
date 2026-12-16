-- 0085: make onboarding bookings usable before an agent profile is linked.
--
-- Fresh signups can create a pending agent row without a membership, but the
-- original bookings schema required agent_id (and the API required a
-- membership). That made the booking flow unreachable at exactly the point
-- it is needed. user_id is the stable better-auth identity (text, not uuid);
-- agent_id may be filled in later without losing the booking.
--
-- The default slot seed lives in a migration because the admin calendar page
-- has been retired. Without it, onboarding_slots stays empty and the real
-- booking flow has nothing for an agent to select. The seed is global
-- (agency_id IS NULL), weekdays only, and guarded per date/time so reruns
-- cannot create duplicate slots.

ALTER TABLE app.onboarding_bookings
  ALTER COLUMN agent_id DROP NOT NULL;

ALTER TABLE app.onboarding_bookings
  ADD COLUMN IF NOT EXISTS user_id text NULL;

ALTER TABLE app.onboarding_bookings
  ADD COLUMN IF NOT EXISTS ghl_event_id text NULL;

ALTER TABLE app.onboarding_bookings
  ADD COLUMN IF NOT EXISTS booked_via text NOT NULL DEFAULT 'internal';

ALTER TABLE app.onboarding_bookings
  ADD COLUMN IF NOT EXISTS notes text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'app.onboarding_bookings'::regclass
      AND conname = 'onboarding_bookings_booked_via_check'
  ) THEN
    ALTER TABLE app.onboarding_bookings
      ADD CONSTRAINT onboarding_bookings_booked_via_check
      CHECK (booked_via IN ('internal', 'ghl'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS onboarding_bookings_user_id_idx
  ON app.onboarding_bookings(user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS onboarding_bookings_ghl_event_id_idx
  ON app.onboarding_bookings(ghl_event_id)
  WHERE ghl_event_id IS NOT NULL;

-- The API enforces one active booking per user. This index makes that rule
-- hold under concurrent requests as well.
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_bookings_active_user_idx
  ON app.onboarding_bookings(user_id)
  WHERE user_id IS NOT NULL
    AND status IN ('pending', 'confirmed');

-- generate_series(0, 13) yields integer day offsets. Postgres has no
-- generate_series(date, date, integer) overload, so the dates are derived
-- from CURRENT_DATE + offset rather than from a date series directly.
INSERT INTO app.onboarding_slots
  (agency_id, date, start_time, end_time, capacity, is_active)
SELECT
  NULL,
  (CURRENT_DATE + days.day_offset)::date,
  times.start_time,
  times.end_time,
  5,
  true
FROM generate_series(0, 13) AS days(day_offset)
CROSS JOIN (
  VALUES
    ('09:00'::time, '09:30'::time),
    ('11:00'::time, '11:30'::time),
    ('14:00'::time, '14:30'::time)
) AS times(start_time, end_time)
WHERE EXTRACT(ISODOW FROM (CURRENT_DATE + days.day_offset)::date) BETWEEN 1 AND 5
  AND NOT EXISTS (
    SELECT 1
    FROM app.onboarding_slots existing
    WHERE existing.date = (CURRENT_DATE + days.day_offset)::date
      AND existing.start_time = times.start_time
      AND existing.agency_id IS NULL
  );

-- ALTER TABLE does not remove RLS or policies, but ensure the repository's
-- allow_all convention remains present after this migration.
ALTER TABLE app.onboarding_bookings ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'app'
      AND tablename = 'onboarding_bookings'
      AND policyname = 'allow_all'
  ) THEN
    CREATE POLICY allow_all
      ON app.onboarding_bookings
      FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
