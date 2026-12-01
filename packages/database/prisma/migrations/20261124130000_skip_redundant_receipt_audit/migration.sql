BEGIN;

-- The receipt timestamp still advances to rotate candidates and guard concurrent updates.
-- Only terminal tasks with an unchanged result and unchanged business fields qualify.
CREATE FUNCTION public.is_delivery_receipt_check_only(previous JSONB, following JSONB) RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT previous->>'status' IN ('SENT', 'FAILED')
    AND following->>'delivery_checked_at' IS NOT NULL
    AND previous->>'delivery_checked_at' IS DISTINCT FROM following->>'delivery_checked_at'
    AND previous - ARRAY['delivery_checked_at', 'updated_at'] = following - ARRAY['delivery_checked_at', 'updated_at'];
$$;

CREATE OR REPLACE FUNCTION public.capture_audit_row_change() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  previous JSONB;
  following JSONB;
  image JSONB;
  target_store UUID;
  parent_id UUID;
  bigint_column TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN previous := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN following := to_jsonb(NEW); END IF;
  IF previous IS NOT DISTINCT FROM following THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME IN ('employee_closing_deliveries', 'employee_settlement_deliveries')
    AND public.is_delivery_receipt_check_only(previous, following) THEN
    RETURN NEW;
  END IF;
  image := COALESCE(following, previous);
  IF TG_TABLE_NAME = 'stores' THEN target_store := (image->>'id')::uuid;
  ELSIF TG_ARGV[0] = '' THEN target_store := (image->>'store_id')::uuid;
  ELSE
    parent_id := (image->>TG_ARGV[1])::uuid;
    IF TG_ARGV[0] = 'expense_rule_revisions' THEN
      SELECT i.store_id INTO target_store FROM expense_rule_revisions r JOIN expense_items i ON i.id = r.item_id WHERE r.id = parent_id;
    ELSE
      EXECUTE format('SELECT store_id FROM %I WHERE id = $1', TG_ARGV[0]) INTO target_store USING parent_id;
    END IF;
    -- A parent's BEFORE DELETE image also scopes cascading child deletions.
    IF target_store IS NULL THEN
      SELECT store_id INTO target_store FROM audit_row_changes
      WHERE transaction_id = txid_current()::text AND table_name = TG_ARGV[0] AND row_id = parent_id
      ORDER BY id DESC LIMIT 1;
    END IF;
  END IF;
  IF target_store IS NULL THEN RAISE EXCEPTION 'Cannot scope audit row change for %', TG_TABLE_NAME; END IF;
  IF TG_TABLE_NAME <> 'stores' AND NOT EXISTS (SELECT 1 FROM stores WHERE id = target_store) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  -- JSON integers must remain exact when Prisma reads the private images.
  FOREACH bigint_column IN ARRAY string_to_array(TG_ARGV[3], ',') LOOP
    IF previous->bigint_column <> 'null'::jsonb THEN previous := jsonb_set(previous, ARRAY[bigint_column], to_jsonb(previous->>bigint_column)); END IF;
    IF following->bigint_column <> 'null'::jsonb THEN following := jsonb_set(following, ARRAY[bigint_column], to_jsonb(following->>bigint_column)); END IF;
  END LOOP;
  INSERT INTO audit_row_changes(store_id, transaction_id, table_name, row_id, before_json, after_json)
  VALUES(target_store, txid_current()::text, TG_TABLE_NAME, (image->>TG_ARGV[2])::uuid, previous, following);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

COMMIT;
