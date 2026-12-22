CREATE TABLE cash_adjustments (
  id TEXT PRIMARY KEY NOT NULL,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  business_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN -9007199254740991 AND 9007199254740991 AND amount_cents <> 0),
  note TEXT CHECK (length(note) <= 500),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX cash_adjustments_store_id_business_date_created_at_id_idx
  ON cash_adjustments (store_id, business_date, created_at, id);
