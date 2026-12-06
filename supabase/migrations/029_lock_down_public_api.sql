-- Lock the Data API to what the public map is allowed to see.
-- Safe to re-run. Does not delete rows.
-- The Node server must keep using SUPABASE_SERVICE_ROLE_KEY: service_role
-- bypasses RLS and is the only writer. Do not run 005 or 013 after this file;
-- those older scripts open locations and provider_profiles to every role.
-- Apply in the Supabase SQL editor after 001–028. Do not apply from CI.

-- ---------------------------------------------------------------------------
-- locations: anon may read live cards only, and not the private columns.
-- service_role still sees trashed rows and every column.
-- ---------------------------------------------------------------------------

ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "locations_select_all" ON public.locations;
DROP POLICY IF EXISTS "locations_insert_all" ON public.locations;
DROP POLICY IF EXISTS "locations_update_all" ON public.locations;
DROP POLICY IF EXISTS "locations_delete_all" ON public.locations;
DROP POLICY IF EXISTS "locations_anon_select" ON public.locations;
DROP POLICY IF EXISTS "locations_public_select" ON public.locations;

CREATE POLICY "locations_public_select"
  ON public.locations
  FOR SELECT
  TO anon, authenticated
  USING (deleted_at IS NULL);

DROP POLICY IF EXISTS "locations_service_all" ON public.locations;
CREATE POLICY "locations_service_all"
  ON public.locations
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON TABLE public.locations FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  lat,
  lng,
  cat,
  title,
  text,
  rating,
  reviews_count,
  open_status,
  working_hours,
  phone,
  address,
  schedule,
  subcats,
  prices,
  reviews,
  photos,
  created_at,
  updated_at,
  custom_subcats,
  business_status
) ON public.locations TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Profiles, accounts, tokens, orders: no anon access at all.
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "provider_profiles_select_all" ON public.provider_profiles;
DROP POLICY IF EXISTS "provider_profiles_insert_all" ON public.provider_profiles;
DROP POLICY IF EXISTS "provider_profiles_update_all" ON public.provider_profiles;
DROP POLICY IF EXISTS "provider_profiles_delete_all" ON public.provider_profiles;

ALTER TABLE public.provider_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "provider_profiles_service_all" ON public.provider_profiles;
CREATE POLICY "provider_profiles_service_all"
  ON public.provider_profiles
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

ALTER TABLE public.otp_codes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "otp_codes_service_all" ON public.otp_codes;
CREATE POLICY "otp_codes_service_all"
  ON public.otp_codes
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

ALTER TABLE public.telegram_link_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "telegram_link_tokens_service_all" ON public.telegram_link_tokens;
CREATE POLICY "telegram_link_tokens_service_all"
  ON public.telegram_link_tokens
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'password_reset_tokens'
  ) THEN
    EXECUTE 'ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_select_all" ON public.password_reset_tokens';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_insert_all" ON public.password_reset_tokens';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_update_all" ON public.password_reset_tokens';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_tokens_select_all" ON public.password_reset_tokens';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_tokens_insert_all" ON public.password_reset_tokens';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_tokens_update_all" ON public.password_reset_tokens';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_tokens_delete_all" ON public.password_reset_tokens';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_tokens_anon_all" ON public.password_reset_tokens';
    EXECUTE 'DROP POLICY IF EXISTS "password_reset_tokens_service_all" ON public.password_reset_tokens';
    EXECUTE $p$
      CREATE POLICY "password_reset_tokens_service_all"
        ON public.password_reset_tokens
        FOR ALL
        TO service_role
        USING (true)
        WITH CHECK (true)
    $p$;
  END IF;
END $$;

-- Reviews carry the account id. The map reads locations.reviews, not this table.
DROP POLICY IF EXISTS "location_reviews_public_select" ON public.location_reviews;
ALTER TABLE public.location_reviews ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Take write (and, where noted, read) grants off the public roles.
-- RLS already blocked most of these writes; the grants were the footgun.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users',
    'provider_profiles',
    'otp_codes',
    'telegram_link_tokens',
    'password_reset_tokens',
    'catalog_snapshots',
    'bookings',
    'master_time_off',
    'service_orders',
    'client_favorites',
    'location_reviews',
    'moderation_reports',
    'analytics_events',
    'analytics_daily',
    'analytics_search_daily',
    'analytics_location_daily',
    'claim_requests',
    'telegram_claim_sessions',
    'telegram_claim_login_tokens',
    'import_candidates',
    'import_runs',
    'places_response_cache'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
      EXECUTE format(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role',
        t
      );
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'catalog_clicks',
    'location_services',
    'master_services',
    'master_weekly_hours',
    'masters'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      EXECUTE format(
        'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM PUBLIC, anon, authenticated',
        t
      );
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.locations TO service_role;

-- ---------------------------------------------------------------------------
-- Helper functions: fixed search_path (advisor 0011). EXECUTE stays service_role.
-- ---------------------------------------------------------------------------

ALTER FUNCTION public.analytics_event_source(text, text, text, text) SET search_path = public;
ALTER FUNCTION public.analytics_event_device(text) SET search_path = public;
ALTER FUNCTION public.analytics_search_q(jsonb) SET search_path = public;
ALTER FUNCTION public.analytics_search_zero(smallint, jsonb) SET search_path = public;
ALTER FUNCTION public.analytics_dim_match(text, text) SET search_path = public;
ALTER FUNCTION public.analytics_is_public_event(text, text) SET search_path = public;

REVOKE ALL ON FUNCTION public.analytics_event_source(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_event_device(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_search_q(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_search_zero(smallint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_dim_match(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_is_public_event(text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.analytics_event_source(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.analytics_event_device(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.analytics_search_q(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.analytics_search_zero(smallint, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.analytics_dim_match(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.analytics_is_public_event(text, text) TO service_role;
