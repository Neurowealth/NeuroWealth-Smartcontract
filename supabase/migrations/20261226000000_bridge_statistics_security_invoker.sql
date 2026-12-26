-- bridge_statistics aggregates bridge_transfers. A regular view executes with
-- the view owner's privileges and can therefore bypass bridge_transfers RLS.
-- Use the caller's privileges so the existing bridge_transfers policies apply.
ALTER VIEW public.bridge_statistics SET (security_invoker = true);

-- The view is in the exposed public schema; do not leave it readable through
-- Supabase's default API roles. Trusted application roles may be granted access
-- explicitly without weakening bridge_transfers RLS.
REVOKE ALL ON TABLE public.bridge_statistics FROM anon, authenticated;
