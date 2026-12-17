-- DC-040. Apply only to the team's Supabase project, as its database administrator.
-- This is NOT a migration for the separate application PostgreSQL database.
-- The public deletion request path asks which confirmed account owns an email.
-- Only the service role (the API's secret key) may call it; signed-in and
-- anonymous clients cannot, so it cannot be used to discover accounts.
BEGIN;
CREATE OR REPLACE FUNCTION public.planpal_account_id_for_email(p_email text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id FROM auth.users u
  WHERE lower(u.email) = lower(btrim(p_email))
    AND u.email_confirmed_at IS NOT NULL
    AND u.is_anonymous IS NOT TRUE
    AND u.deleted_at IS NULL
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.planpal_account_id_for_email(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.planpal_account_id_for_email(text) TO service_role;
COMMIT;
