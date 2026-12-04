ALTER TABLE "service_item_price_options"
  ADD COLUMN "automatic_discount_amount_cents" BIGINT,
  ADD COLUMN "automatic_discount_rate_bps" INTEGER,
  ADD CONSTRAINT "service_item_price_options_valid_automatic_discount" CHECK (
    ("automatic_discount_amount_cents" IS NULL OR "automatic_discount_amount_cents" BETWEEN 0 AND "price_cents")
    AND ("automatic_discount_rate_bps" IS NULL OR "automatic_discount_rate_bps" BETWEEN 0 AND 10000)
    AND ("automatic_discount_amount_cents" IS NULL OR "automatic_discount_rate_bps" IS NULL)
  );

ALTER TABLE "work_record_service_snapshots"
  ADD COLUMN "automatic_discount_amount_cents" BIGINT,
  ADD COLUMN "automatic_discount_rate_bps" INTEGER,
  ADD CONSTRAINT "work_record_service_snapshots_valid_automatic_discount" CHECK (
    ("automatic_discount_amount_cents" IS NULL OR "automatic_discount_amount_cents" >= 0)
    AND ("automatic_discount_rate_bps" IS NULL OR "automatic_discount_rate_bps" BETWEEN 0 AND 10000)
    AND ("automatic_discount_amount_cents" IS NULL OR "automatic_discount_rate_bps" IS NULL)
    AND (NOT "is_custom" OR ("automatic_discount_amount_cents" IS NULL AND "automatic_discount_rate_bps" IS NULL))
  );
