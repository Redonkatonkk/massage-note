-- Closing uses the store revision from its preview and checks the cycle and
-- notification targets in its write batch. Imports run with writes fenced.
CREATE TRIGGER financial_gift_card_sales_insert AFTER INSERT ON gift_card_sales
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_gift_card_sales_update AFTER UPDATE ON gift_card_sales
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER financial_gift_card_sales_delete AFTER DELETE ON gift_card_sales
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (OLD.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

DROP TRIGGER financial_stores_update;
CREATE TRIGGER financial_stores_update AFTER UPDATE ON stores
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1 AND
  (NEW.payroll_payout_rules IS NOT OLD.payroll_payout_rules OR NEW.timezone <> OLD.timezone
    OR NEW.name <> OLD.name OR NEW.closing_default_locale <> OLD.closing_default_locale)
BEGIN
  INSERT INTO store_financial_versions (store_id, version) VALUES (NEW.id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;
