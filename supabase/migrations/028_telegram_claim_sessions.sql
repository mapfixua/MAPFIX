-- Optional sessions and one-time login tokens for claim-via-Telegram.
-- Additive only. Do not apply to production until the related deploy is approved.

CREATE TABLE IF NOT EXISTS public.telegram_claim_sessions (
  telegram_id bigint PRIMARY KEY,
  location_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telegram_claim_sessions_expires_idx
  ON public.telegram_claim_sessions (expires_at);

ALTER TABLE public.telegram_claim_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "telegram_claim_sessions_service_all" ON public.telegram_claim_sessions;
CREATE POLICY "telegram_claim_sessions_service_all"
  ON public.telegram_claim_sessions FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON public.telegram_claim_sessions FROM anon, authenticated;

COMMENT ON TABLE public.telegram_claim_sessions IS
  'Short-lived bot sessions after a signed claim start link. Written by API service_role only.';

CREATE TABLE IF NOT EXISTS public.telegram_claim_login_tokens (
  jti text PRIMARY KEY,
  user_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telegram_claim_login_tokens_user_idx
  ON public.telegram_claim_login_tokens (user_id, created_at DESC);

ALTER TABLE public.telegram_claim_login_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "telegram_claim_login_tokens_service_all" ON public.telegram_claim_login_tokens;
CREATE POLICY "telegram_claim_login_tokens_service_all"
  ON public.telegram_claim_login_tokens FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON public.telegram_claim_login_tokens FROM anon, authenticated;

COMMENT ON TABLE public.telegram_claim_login_tokens IS
  'One-time cabinet login tokens issued after a successful Telegram contact claim.';

-- Rollback (only if you need to undo this migration):
--   DROP TABLE IF EXISTS public.telegram_claim_login_tokens;
--   DROP TABLE IF EXISTS public.telegram_claim_sessions;
