CREATE TABLE "cash_adjustments" (
  "id" UUID PRIMARY KEY,
  "store_id" UUID NOT NULL REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "business_date" DATE NOT NULL,
  "amount_cents" BIGINT NOT NULL CHECK ("amount_cents" BETWEEN -9007199254740991 AND 9007199254740991 AND "amount_cents" <> 0),
  "note" TEXT CHECK (length("note") <= 500),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "cash_adjustments_store_id_business_date_created_at_id_idx"
  ON "cash_adjustments" ("store_id", "business_date", "created_at", "id");
