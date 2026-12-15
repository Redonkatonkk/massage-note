CREATE TABLE application_write_control (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  epoch INTEGER NOT NULL CHECK (epoch > 0),
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
) STRICT;

INSERT INTO application_write_control (id, epoch, enabled) VALUES (1, 1, 0);

CREATE TABLE command_versions (
  scope TEXT PRIMARY KEY,
  version INTEGER NOT NULL CHECK (version > 0)
) STRICT;

CREATE TABLE command_receipts (
  identity TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  write_epoch INTEGER NOT NULL,
  expected_version INTEGER NOT NULL CHECK (expected_version >= 0),
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL CHECK (response_status BETWEEN 200 AND 299),
  response_json TEXT NOT NULL CHECK (json_valid(response_json)),
  expires_at TEXT NOT NULL
) STRICT;

CREATE INDEX command_receipts_expiration ON command_receipts(expires_at);

CREATE TRIGGER guard_command_receipt BEFORE INSERT ON command_receipts
BEGIN
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_WRITE_FENCED')
  WHERE NOT EXISTS (
    SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 1 AND epoch = NEW.write_epoch
  );
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_VERSION_CHANGED')
  WHERE NEW.expected_version <> COALESCE((SELECT version FROM command_versions WHERE scope = NEW.scope), 0);
END;

CREATE TRIGGER advance_command_version AFTER INSERT ON command_receipts
BEGIN
  INSERT INTO command_versions (scope, version) VALUES (NEW.scope, NEW.expected_version + 1)
  ON CONFLICT (scope) DO UPDATE SET version = excluded.version;
END;
