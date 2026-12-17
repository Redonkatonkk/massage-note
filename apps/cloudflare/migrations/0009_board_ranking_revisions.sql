CREATE TABLE store_ranking_versions (
  store_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL
) STRICT;

CREATE TRIGGER ranking_board_insert AFTER INSERT ON daily_boards
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_ranking_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER ranking_board_update AFTER UPDATE ON daily_boards
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_ranking_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER ranking_board_delete AFTER DELETE ON daily_boards
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_ranking_versions (store_id, version) VALUES (OLD.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER ranking_member_insert AFTER INSERT ON store_memberships
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_ranking_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER ranking_member_update AFTER UPDATE ON store_memberships
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
  AND (NEW.display_name IS NOT OLD.display_name OR NEW.employment_type IS NOT OLD.employment_type
    OR NEW.joined_at IS NOT OLD.joined_at OR NEW.status IS NOT OLD.status
    OR NEW.deleted_at IS NOT OLD.deleted_at OR NEW.is_service_provider IS NOT OLD.is_service_provider)
BEGIN
  INSERT INTO store_ranking_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER ranking_member_delete AFTER DELETE ON store_memberships
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_ranking_versions (store_id, version) VALUES (OLD.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;

CREATE TRIGGER ranking_undo_insert AFTER INSERT ON audit_undos
WHEN (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO store_ranking_versions (store_id, version) VALUES (NEW.store_id, 1)
  ON CONFLICT (store_id) DO UPDATE SET version = version + 1;
END;
