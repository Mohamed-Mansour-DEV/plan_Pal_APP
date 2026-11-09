-- Apply only to the team's Supabase project, as its database administrator.
-- This is NOT a migration for the separate application PostgreSQL database.
-- No arguments: callers cannot supply another user's identity/session ID.
BEGIN;
CREATE OR REPLACE FUNCTION public.planpal_session_active()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id::text = (SELECT auth.jwt()->>'session_id')
      AND s.user_id = (SELECT auth.uid())
      AND (s.not_after IS NULL OR s.not_after > now())
  );
$$;
REVOKE ALL ON FUNCTION public.planpal_session_active() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.planpal_session_active() TO authenticated;
COMMIT;
