-- =============================================================================
-- Mapfix: sync_database.sql
-- Idempotent full schema sync for passwordless Telegram OTP auth.
--
-- Safe to re-run: uses IF NOT EXISTS / ADD COLUMN IF NOT EXISTS.
-- Does NOT drop tables or truncate data.
--
-- Aligns with application code in:
--   supabaseClient.js, otp-auth.js, telegram-auth.js, telegram-bot.js, server.js
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. USERS — extend existing table (core auth + Telegram OTP fields)
-- ---------------------------------------------------------------------------
-- Code expects: id, login, password_hash, role, phone, telegram_id, telegram_linked_at

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_id bigint;
ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_linked_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at timestamptz;
ALTER TABLE users ALTER COLUMN created_at SET DEFAULT now();

COMMENT ON COLUMN users.phone IS 'E.164 normalized phone (+380...) for OTP login';
COMMENT ON COLUMN users.telegram_id IS 'Telegram chat_id for Bot API sendMessage';
COMMENT ON COLUMN users.telegram_linked_at IS 'When user completed /start link_<token> in bot';

CREATE UNIQUE INDEX IF NOT EXISTS users_phone_unique
  ON users (phone)
  WHERE phone IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_id_unique
  ON users (telegram_id)
  WHERE telegram_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone);
CREATE INDEX IF NOT EXISTS users_phone_lookup ON users (phone);

-- ---------------------------------------------------------------------------
-- 2. OTP_CODES — hashed one-time codes for login
-- ---------------------------------------------------------------------------
-- Code (otp-auth.js) uses: phone, code_hash, expires_at, attempts, max_attempts, consumed_at, created_at

CREATE TABLE IF NOT EXISTS otp_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS code_hash text;
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5;
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS consumed_at timestamptz;
ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'otp_codes_attempts_non_negative'
  ) THEN
    ALTER TABLE otp_codes
      ADD CONSTRAINT otp_codes_attempts_non_negative CHECK (attempts >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'otp_codes_max_attempts_positive'
  ) THEN
    ALTER TABLE otp_codes
      ADD CONSTRAINT otp_codes_max_attempts_positive CHECK (max_attempts > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'otp_codes_expires_after_created'
  ) THEN
    ALTER TABLE otp_codes
      ADD CONSTRAINT otp_codes_expires_after_created CHECK (expires_at > created_at);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_otp_codes_phone_created
  ON otp_codes (phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_otp_codes_expires_at
  ON otp_codes (expires_at);

CREATE INDEX IF NOT EXISTS idx_otp_codes_active
  ON otp_codes (phone)
  WHERE consumed_at IS NULL;

COMMENT ON TABLE otp_codes IS 'Short-lived hashed OTP codes for passwordless login';

-- ---------------------------------------------------------------------------
-- 3. TELEGRAM_LINK_TOKENS — deep-link tokens for t.me/Bot?start=link_<token>
-- ---------------------------------------------------------------------------
-- Code (telegram-auth.js) uses: token, user_id, phone, expires_at, used_at, telegram_id, created_at

CREATE TABLE IF NOT EXISTS telegram_link_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  phone text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  telegram_id bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE telegram_link_tokens ADD COLUMN IF NOT EXISTS token text;
ALTER TABLE telegram_link_tokens ADD COLUMN IF NOT EXISTS user_id uuid;
ALTER TABLE telegram_link_tokens ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE telegram_link_tokens ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE telegram_link_tokens ADD COLUMN IF NOT EXISTS used_at timestamptz;
ALTER TABLE telegram_link_tokens ADD COLUMN IF NOT EXISTS telegram_id bigint;
ALTER TABLE telegram_link_tokens ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'link_token_expires_after_created'
  ) THEN
    ALTER TABLE telegram_link_tokens
      ADD CONSTRAINT link_token_expires_after_created CHECK (expires_at > created_at);
  END IF;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'link_token_expires_after_created constraint skipped: %', SQLERRM;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS telegram_link_tokens_token_key
  ON telegram_link_tokens (token);

CREATE INDEX IF NOT EXISTS idx_telegram_link_tokens_token
  ON telegram_link_tokens (token);

CREATE INDEX IF NOT EXISTS idx_telegram_link_tokens_user_id
  ON telegram_link_tokens (user_id);

CREATE INDEX IF NOT EXISTS idx_telegram_link_tokens_expires
  ON telegram_link_tokens (expires_at);

COMMENT ON TABLE telegram_link_tokens IS 'Deep-link tokens to bind telegram_id to user/phone via bot /start';

-- ---------------------------------------------------------------------------
-- 4. LOCATIONS — map points (Vercel-safe persistence)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS locations (
  id text PRIMARY KEY,
  provider_id uuid,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  cat text NOT NULL DEFAULT 'beauty',
  title text NOT NULL,
  text text DEFAULT '',
  rating numeric DEFAULT 0,
  reviews_count integer DEFAULT 0,
  open_status text DEFAULT 'open',
  working_hours text DEFAULT '09:00 - 18:00',
  phone text DEFAULT '',
  address text DEFAULT '',
  schedule jsonb DEFAULT '{}'::jsonb,
  subcats jsonb DEFAULT '[]'::jsonb,
  prices jsonb DEFAULT '{}'::jsonb,
  reviews jsonb DEFAULT '[]'::jsonb,
  import_source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_locations_cat ON locations (cat);
CREATE INDEX IF NOT EXISTS idx_locations_provider ON locations (provider_id);
CREATE INDEX IF NOT EXISTS idx_locations_geo ON locations (lat, lng);

COMMENT ON TABLE locations IS 'Mapfix map points; sync from data.json / import scripts';

ALTER TABLE locations ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.locations ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.locations ADD COLUMN IF NOT EXISTS deleted_reason text;

DROP POLICY IF EXISTS "locations_select_all" ON locations;
DROP POLICY IF EXISTS "locations_insert_all" ON locations;
DROP POLICY IF EXISTS "locations_update_all" ON locations;
DROP POLICY IF EXISTS "locations_delete_all" ON locations;
DROP POLICY IF EXISTS "locations_anon_select" ON public.locations;
DROP POLICY IF EXISTS "locations_public_select" ON public.locations;
DROP POLICY IF EXISTS "locations_service_all" ON public.locations;

-- Live cards only. Trashed rows and writes stay on service_role (migration 029).
CREATE POLICY "locations_public_select"
  ON public.locations FOR SELECT
  USING (deleted_at IS NULL);

CREATE POLICY "locations_service_all"
  ON public.locations FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.locations FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4b. PROVIDER PROFILES — company name / phone / catalog prefs (Vercel-safe)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS provider_profiles (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  company_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  service_categories jsonb NOT NULL DEFAULT '[]'::jsonb,
  service_subcategories jsonb NOT NULL DEFAULT '[]'::jsonb,
  custom_subcategories jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE provider_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "provider_profiles_select_all" ON provider_profiles;
DROP POLICY IF EXISTS "provider_profiles_insert_all" ON provider_profiles;
DROP POLICY IF EXISTS "provider_profiles_update_all" ON provider_profiles;
DROP POLICY IF EXISTS "provider_profiles_delete_all" ON provider_profiles;
DROP POLICY IF EXISTS "provider_profiles_service_all" ON provider_profiles;

CREATE POLICY "provider_profiles_service_all"
  ON provider_profiles FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.provider_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.provider_profiles TO service_role;

-- ---------------------------------------------------------------------------
-- 4c. Places import v2 — place id, review dates, staging (idempotent)
-- ---------------------------------------------------------------------------

ALTER TABLE public.locations ADD COLUMN IF NOT EXISTS google_place_id text;
ALTER TABLE public.locations ADD COLUMN IF NOT EXISTS business_status text;
ALTER TABLE public.locations ADD COLUMN IF NOT EXISTS last_review_at timestamptz;
ALTER TABLE public.locations ADD COLUMN IF NOT EXISTS review_dates jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS locations_google_place_id_unique
  ON public.locations (google_place_id)
  WHERE google_place_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.import_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  place_id text NOT NULL,
  wave text NOT NULL,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  proposed_cat text,
  proposed_subcats jsonb NOT NULL DEFAULT '[]'::jsonb,
  proposed_services jsonb NOT NULL DEFAULT '[]'::jsonb,
  proposed_title text,
  proposed_phone text,
  proposed_address text,
  proposed_lat double precision,
  proposed_lng double precision,
  proposed_working_hours text,
  classifier_confidence numeric,
  classifier_reasoning text,
  verification jsonb,
  dedup_status text NOT NULL,
  business_status text,
  review_dates jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_review_at timestamptz,
  status text NOT NULL DEFAULT 'pending',
  needs_review boolean NOT NULL DEFAULT false,
  reject_reason text,
  published_location_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT import_candidates_place_wave_unique UNIQUE (place_id, wave),
  CONSTRAINT import_candidates_status_chk CHECK (status IN ('pending', 'approved', 'rejected', 'published', 'needs_classify')),
  CONSTRAINT import_candidates_dedup_chk CHECK (
    dedup_status = 'new'
    OR dedup_status LIKE 'duplicate_of %'
    OR dedup_status LIKE 'possible_branch_of %'
    OR dedup_status LIKE 'matches_deleted %'
    OR dedup_status LIKE 'matches_claimed %'
  )
);

CREATE INDEX IF NOT EXISTS idx_import_candidates_wave_status
  ON public.import_candidates (wave, status);

ALTER TABLE public.import_candidates DROP CONSTRAINT IF EXISTS import_candidates_status_chk;
ALTER TABLE public.import_candidates
  ADD CONSTRAINT import_candidates_status_chk
  CHECK (status IN ('pending', 'approved', 'rejected', 'published', 'needs_classify'));

UPDATE public.import_candidates
SET
  status = 'needs_classify',
  needs_review = true,
  reject_reason = NULL,
  updated_at = now()
WHERE status = 'rejected'
  AND reject_reason = 'classify_error';

ALTER TABLE public.import_candidates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "import_candidates_select_all" ON public.import_candidates;
DROP POLICY IF EXISTS "import_candidates_insert_all" ON public.import_candidates;
DROP POLICY IF EXISTS "import_candidates_update_all" ON public.import_candidates;
DROP POLICY IF EXISTS "import_candidates_delete_all" ON public.import_candidates;
DROP POLICY IF EXISTS "import_candidates_service_all" ON public.import_candidates;

REVOKE ALL ON TABLE public.import_candidates FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.import_candidates TO service_role;

CREATE POLICY "import_candidates_service_all"
  ON public.import_candidates
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Chunk cursor, backfill report, and Places response cache. Service role only.
CREATE TABLE IF NOT EXISTS public.import_runs (
  id text PRIMARY KEY,
  kind text NOT NULL,
  wave text,
  query text,
  status text NOT NULL DEFAULT 'running',
  cursor jsonb NOT NULL DEFAULT '{}'::jsonb,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  report jsonb NOT NULL DEFAULT '{}'::jsonb,
  text_search_used integer NOT NULL DEFAULT 0,
  details_used integer NOT NULL DEFAULT 0,
  max_text_search integer NOT NULL DEFAULT 800,
  max_details integer NOT NULL DEFAULT 800,
  locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT import_runs_kind_chk CHECK (kind IN ('wave', 'backfill')),
  CONSTRAINT import_runs_status_chk CHECK (status IN ('running', 'done', 'error'))
);

CREATE TABLE IF NOT EXISTS public.places_response_cache (
  cache_key text PRIMARY KEY,
  kind text NOT NULL DEFAULT 'text',
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.places_response_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "import_runs_service_all" ON public.import_runs;
DROP POLICY IF EXISTS "places_response_cache_service_all" ON public.places_response_cache;

REVOKE ALL ON TABLE public.import_runs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.places_response_cache FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.import_runs TO service_role;
GRANT ALL ON TABLE public.places_response_cache TO service_role;

CREATE POLICY "import_runs_service_all"
  ON public.import_runs
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY "places_response_cache_service_all"
  ON public.places_response_cache
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

COMMIT;

-- ---------------------------------------------------------------------------
-- 5. Post-sync verification (read-only)
-- ---------------------------------------------------------------------------

SELECT
  'users' AS table_name,
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'users'
  AND column_name IN ('id', 'login', 'password_hash', 'role', 'phone', 'telegram_id', 'telegram_linked_at')
ORDER BY column_name;

SELECT
  'otp_codes' AS table_name,
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'otp_codes'
ORDER BY ordinal_position;

SELECT
  'telegram_link_tokens' AS table_name,
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'telegram_link_tokens'
ORDER BY ordinal_position;

SELECT
  'locations' AS table_name,
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'locations'
ORDER BY ordinal_position;

SELECT
  'provider_profiles' AS table_name,
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'provider_profiles'
ORDER BY ordinal_position;
