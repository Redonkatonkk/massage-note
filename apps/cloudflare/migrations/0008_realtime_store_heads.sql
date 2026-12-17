-- Cloudflare sockets need a commit-ordered position. NAS outbox UUIDs and
-- timestamps survive transfer, but the timestamp can precede the commit.
CREATE TABLE realtime_store_heads (
  store_id TEXT PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  entity_type TEXT,
  business_date TEXT,
  event_id TEXT
) STRICT;

CREATE TRIGGER realtime_outbox_insert AFTER INSERT ON domain_outbox
WHEN NEW.topic = 'store.changed' AND (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO realtime_store_heads (store_id, revision, entity_type, business_date, event_id)
  VALUES (NEW.store_id, 1, json_extract(NEW.payload_json, '$.entityType'), json_extract(NEW.payload_json, '$.businessDate'), NEW.id)
  ON CONFLICT (store_id) DO UPDATE SET revision = revision + 1,
    entity_type = excluded.entity_type, business_date = excluded.business_date, event_id = excluded.event_id;
END;

CREATE TABLE realtime_user_revocations (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revoked_at_seconds INTEGER NOT NULL
) STRICT;
