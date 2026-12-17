-- One command commits all of its audit events in one D1 batch and gives them one transaction id (an edit with a
-- payment writes the edit, payment and handoff audits). Each event used to advance the store's realtime revision, so
-- such a save moved it by two or more and every open board fell back to a full resync. Events that share a
-- transaction id now advance the revision once. They keep the entity frame only while they agree on entity type and
-- business date; otherwise the head loses its entity type and sockets resync exactly as before.
--
-- Invariant: a transaction id never spans two D1 commits, so every committed batch with at least one store.changed
-- event still advances the revision by at least one. Events without a transaction id (NAS-shaped payloads and direct
-- outbox inserts) each advance it, as before. An event that moves its entity to another business date is published
-- without a transaction id or business date (audit-d1.mts): alone it sends an undated frame that every open board
-- re-reads, and with a payment the command still advances the revision by two and resyncs. Adding a nullable column
-- rewrites no rows.
ALTER TABLE realtime_store_heads ADD COLUMN transaction_id TEXT;

DROP TRIGGER IF EXISTS realtime_outbox_insert;

CREATE TRIGGER realtime_outbox_insert AFTER INSERT ON domain_outbox
WHEN NEW.topic = 'store.changed' AND (SELECT enabled FROM application_write_control WHERE id = 1) = 1
BEGIN
  INSERT INTO realtime_store_heads (store_id, revision, entity_type, business_date, event_id, transaction_id)
  VALUES (NEW.store_id, 1, json_extract(NEW.payload_json, '$.entityType'), json_extract(NEW.payload_json, '$.businessDate'), NEW.id,
    json_extract(NEW.payload_json, '$.transactionId'))
  ON CONFLICT (store_id) DO UPDATE SET
    revision = CASE WHEN transaction_id IS NOT NULL AND transaction_id = excluded.transaction_id THEN revision ELSE revision + 1 END,
    entity_type = CASE WHEN transaction_id IS NOT NULL AND transaction_id = excluded.transaction_id
      AND NOT (entity_type IS excluded.entity_type AND business_date IS excluded.business_date) THEN NULL ELSE excluded.entity_type END,
    business_date = CASE WHEN transaction_id IS NOT NULL AND transaction_id = excluded.transaction_id
      AND NOT (entity_type IS excluded.entity_type AND business_date IS excluded.business_date) THEN NULL ELSE excluded.business_date END,
    event_id = excluded.event_id,
    transaction_id = excluded.transaction_id;
END;
