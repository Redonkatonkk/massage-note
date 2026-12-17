-- The token guards the full financial snapshot used to prepare a cash settlement.
-- Fenced imports restore their snapshots without advancing the token.
CREATE TABLE store_financial_versions (
  store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0)
) STRICT;

CREATE TABLE cash_settlement_batch_rows (
  batch_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  PRIMARY KEY (batch_id, ordinal)
) STRICT;

CREATE TRIGGER financial_work_records_insert AFTER INSERT ON work_records
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_work_records_update AFTER UPDATE ON work_records
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_work_records_delete AFTER DELETE ON work_records
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (OLD.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_store_memberships_insert AFTER INSERT ON store_memberships
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_store_memberships_update AFTER UPDATE ON store_memberships
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_store_memberships_delete AFTER DELETE ON store_memberships
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (OLD.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_daily_cash_settlements_insert AFTER INSERT ON daily_cash_settlements
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_daily_cash_settlements_update AFTER UPDATE ON daily_cash_settlements
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_daily_cash_settlements_delete AFTER DELETE ON daily_cash_settlements
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (OLD.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_payroll_settlements_insert AFTER INSERT ON payroll_settlements
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_payroll_settlements_update AFTER UPDATE ON payroll_settlements
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_payroll_settlements_delete AFTER DELETE ON payroll_settlements
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (OLD.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_payroll_settlement_confirmations_insert AFTER INSERT ON payroll_settlement_confirmations
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1 AND (SELECT store_id FROM payroll_settlements WHERE id = NEW.payroll_settlement_id) IS NOT NULL
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES ((SELECT store_id FROM payroll_settlements WHERE id = NEW.payroll_settlement_id), 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_payroll_settlement_confirmations_update AFTER UPDATE ON payroll_settlement_confirmations
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1 AND (SELECT store_id FROM payroll_settlements WHERE id = NEW.payroll_settlement_id) IS NOT NULL
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES ((SELECT store_id FROM payroll_settlements WHERE id = NEW.payroll_settlement_id), 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_payroll_settlement_confirmations_delete AFTER DELETE ON payroll_settlement_confirmations
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1 AND (SELECT store_id FROM payroll_settlements WHERE id = OLD.payroll_settlement_id) IS NOT NULL
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES ((SELECT store_id FROM payroll_settlements WHERE id = OLD.payroll_settlement_id), 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_stores_update AFTER UPDATE ON stores
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1 AND (NEW.payroll_payout_rules IS NOT OLD.payroll_payout_rules OR NEW.timezone <> OLD.timezone)
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;
