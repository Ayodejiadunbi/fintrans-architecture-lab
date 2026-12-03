-- Purpose: Correct currency validation permissions without
-- granting the application permission to modify currencies.

-- Execute validation using the function owner's privileges.
ALTER FUNCTION public.validate_active_currency(character)
SECURITY DEFINER;

-- Restrict the function's search path to trusted schemas.
ALTER FUNCTION public.validate_active_currency(character)
SET search_path = pg_catalog, public, pg_temp;

-- Remove unrestricted public execution privileges.
REVOKE ALL
ON FUNCTION public.validate_active_currency(character)
FROM PUBLIC;

-- Grant execution permission to the application role.
GRANT EXECUTE
ON FUNCTION public.validate_active_currency(character)
TO fintrans_app;
