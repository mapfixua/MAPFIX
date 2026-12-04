-- Claim review requests when an account phone does not match the card phone.
-- Additive only: new table + optional locations.claim_method. Safe to re-run.
-- Do not run this against production until after the related deploy.

CREATE TABLE IF NOT EXISTS public.claim_requests (
  id text PRIMARY KEY,
  location_id text NOT NULL,
  user_id text NOT NULL,
  user_phone text,
  note text,
  admin_note text,
  status text NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by text
);

CREATE INDEX IF NOT EXISTS claim_requests_status_created_idx
  ON public.claim_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS claim_requests_location_idx
  ON public.claim_requests (location_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS claim_requests_one_pending_idx
  ON public.claim_requests (location_id, user_id)
  WHERE status = 'pending_review';

ALTER TABLE public.claim_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "claim_requests_service_all" ON public.claim_requests;
CREATE POLICY "claim_requests_service_all"
  ON public.claim_requests FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON public.claim_requests FROM anon, authenticated;

COMMENT ON TABLE public.claim_requests IS
  'Owner claim requests that need a phone call to the number on the card. Written by API service_role only.';

ALTER TABLE public.locations ADD COLUMN IF NOT EXISTS claim_method text;

COMMENT ON COLUMN public.locations.claim_method IS
  'How the card was claimed: phone (auto match) or manual (admin after a review request).';

-- Rollback (run only if you need to undo this migration):
--   DROP TABLE IF EXISTS public.claim_requests;
--   ALTER TABLE public.locations DROP COLUMN IF EXISTS claim_method;
