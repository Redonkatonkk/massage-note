CREATE TABLE command_preconditions (
  kind TEXT NOT NULL,
  ok INTEGER NOT NULL CHECK (ok IN (0, 1))
) STRICT;

CREATE TRIGGER reject_invalid_command_precondition BEFORE INSERT ON command_preconditions
WHEN NEW.ok = 0
BEGIN
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_MEMBERSHIP_CHANGED') WHERE NEW.kind = 'membership';
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_VERSION_CHANGED') WHERE NEW.kind = 'version';
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_CLOSING_CHANGED') WHERE NEW.kind = 'open-day';
  SELECT RAISE(ABORT, 'MASSAGE_NOTE_INVALID_PRECONDITION');
END;

CREATE TRIGGER clear_command_precondition AFTER INSERT ON command_preconditions
BEGIN
  DELETE FROM command_preconditions;
END;
