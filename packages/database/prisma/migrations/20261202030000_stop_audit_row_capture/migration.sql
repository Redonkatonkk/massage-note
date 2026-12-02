BEGIN;

-- Preserve the historical journal and undo markers used by scheduling.
DO $$
DECLARE
  attachment RECORD;
BEGIN
  FOR attachment IN
    SELECT n.nspname AS schema_name, c.relname AS table_name, t.tgname AS trigger_name
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE t.tgfoid = 'public.capture_audit_row_change()'::regprocedure
      AND n.nspname = 'public'
      AND NOT t.tgisinternal
    ORDER BY c.relname, t.tgname
  LOOP
    EXECUTE format('DROP TRIGGER %I ON %I.%I', attachment.trigger_name, attachment.schema_name, attachment.table_name);
  END LOOP;
END $$;

DROP FUNCTION public.capture_audit_row_change();
DROP TRIGGER audit_transaction ON public.audit_logs;
DROP FUNCTION public.capture_audit_transaction();

COMMIT;
