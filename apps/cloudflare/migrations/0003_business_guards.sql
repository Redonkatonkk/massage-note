CREATE TRIGGER protect_audit_log_update BEFORE UPDATE ON audit_logs BEGIN
  SELECT RAISE(ABORT, 'AUDIT_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER protect_audit_log_delete BEFORE DELETE ON audit_logs BEGIN
  SELECT RAISE(ABORT, 'AUDIT_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER protect_outbox_update BEFORE UPDATE ON domain_outbox BEGIN
  SELECT RAISE(ABORT, 'AUDIT_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER protect_outbox_delete BEFORE DELETE ON domain_outbox BEGIN
  SELECT RAISE(ABORT, 'AUDIT_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER protect_ai_query_update BEFORE UPDATE OF
  id, conversation_id, store_id, user_id, model_provider, model_name, input_text,
  tool_calls_json, created_at, client_message_id, permission_scope ON ai_query_logs BEGIN
  SELECT RAISE(ABORT, 'AUDIT_HISTORY_IMMUTABLE');
END;

CREATE TRIGGER protect_ai_query_delete BEFORE DELETE ON ai_query_logs BEGIN
  SELECT RAISE(ABORT, 'AUDIT_HISTORY_IMMUTABLE');
END;

-- The fenced empty-database importer restores history without running the
-- business-day command path. Once enabled, writes obey the current closing.
CREATE TRIGGER lost_customer_open_day_insert BEFORE INSERT ON lost_customers
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  SELECT RAISE(ABORT, 'BUSINESS_DAY_CLOSED') WHERE EXISTS (
    SELECT 1 FROM business_day_closings
    WHERE store_id = NEW.store_id AND business_date = NEW.business_date AND status = 'CLOSED'
  );
END;

CREATE TRIGGER lost_customer_open_day_update BEFORE UPDATE ON lost_customers
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  SELECT RAISE(ABORT, 'BUSINESS_DAY_CLOSED') WHERE EXISTS (
    SELECT 1 FROM business_day_closings
    WHERE store_id = NEW.store_id AND business_date = NEW.business_date AND status = 'CLOSED'
  );
END;

CREATE TRIGGER lost_customer_open_day_delete BEFORE DELETE ON lost_customers
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  SELECT RAISE(ABORT, 'BUSINESS_DAY_CLOSED') WHERE EXISTS (
    SELECT 1 FROM business_day_closings
    WHERE store_id = OLD.store_id AND business_date = OLD.business_date AND status = 'CLOSED'
  );
END;
