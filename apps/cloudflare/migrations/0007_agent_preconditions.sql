DROP TRIGGER reject_invalid_command_precondition;

CREATE TRIGGER reject_invalid_command_precondition BEFORE INSERT ON command_preconditions
WHEN NEW.ok = 0
BEGIN
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_MEMBERSHIP_CHANGED') WHERE NEW.kind = 'membership';
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_VERSION_CHANGED') WHERE NEW.kind = 'version';
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_CLOSING_CHANGED') WHERE NEW.kind = 'open-day';
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_AGENT_REVOKED') WHERE NEW.kind = 'agent';
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_WRITE_FENCED') WHERE NEW.kind = 'epoch';
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_INVALID_PRECONDITION');
END;

CREATE INDEX closing_deliveries_claim_order ON employee_closing_deliveries (store_id, created_at, id)
WHERE status IN ('QUEUED', 'CLAIMED');

CREATE INDEX closing_deliveries_receipt_order ON employee_closing_deliveries (store_id, delivery_checked_at, id)
WHERE status IN ('SENT', 'FAILED') AND attempt_count > 0;
