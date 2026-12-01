\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply false
\endif

SET search_path = pg_catalog, public;
SET lock_timeout = '2s';

\if :apply
  CREATE PROCEDURE pg_temp.prune_delivery_receipt_audit()
  LANGUAGE plpgsql AS $$
  DECLARE
    last_id BIGINT := 0;
    high_water BIGINT;
    batch_end BIGINT;
    matching_ids BIGINT[];
    deleted BIGINT;
    total_deleted BIGINT := 0;
  BEGIN
    IF NOT pg_has_role((SELECT relowner FROM pg_class WHERE oid = 'public.audit_row_changes'::regclass), 'USAGE') THEN
      RAISE EXCEPTION 'Use the audit table owner or a database administrator to apply this cleanup';
    END IF;

    SELECT max(id) INTO high_water FROM public.audit_row_changes;
    LOOP
      SELECT max(batch.id), array_agg(batch.id) FILTER (WHERE
        batch.table_name IN ('employee_closing_deliveries', 'employee_settlement_deliveries')
        AND NOT EXISTS (SELECT 1 FROM public.audit_log_transactions AS link WHERE link.transaction_id = batch.transaction_id)
        AND public.is_delivery_receipt_check_only(batch.before_json, batch.after_json)
      ) INTO batch_end, matching_ids
      FROM (
        SELECT id, table_name, transaction_id, before_json, after_json
        FROM public.audit_row_changes
        WHERE id > last_id AND id <= high_water
        ORDER BY id
        LIMIT 2000
      ) AS batch;
      EXIT WHEN batch_end IS NULL;

      IF matching_ids IS NOT NULL THEN
        DELETE FROM public.audit_row_changes WHERE id = ANY(matching_ids);
        GET DIAGNOSTICS deleted = ROW_COUNT;
        total_deleted := total_deleted + deleted;
      END IF;
      last_id := batch_end;
      COMMIT;
    END LOOP;
    RAISE NOTICE 'Removed % redundant receipt audit snapshots', total_deleted;
  END;
  $$;

  CALL pg_temp.prune_delivery_receipt_audit();
  VACUUM (ANALYZE, TRUNCATE FALSE) public.audit_row_changes;
\else
  BEGIN READ ONLY;
  SELECT count(*) AS eligible_receipt_audit_snapshots
  FROM public.audit_row_changes AS change
  WHERE change.table_name IN ('employee_closing_deliveries', 'employee_settlement_deliveries')
    AND NOT EXISTS (SELECT 1 FROM public.audit_log_transactions AS link WHERE link.transaction_id = change.transaction_id)
    AND public.is_delivery_receipt_check_only(change.before_json, change.after_json);
  COMMIT;
\endif
