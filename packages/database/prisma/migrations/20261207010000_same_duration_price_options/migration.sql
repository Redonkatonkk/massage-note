ALTER TABLE "service_item_price_options" ADD COLUMN "price_option_label" VARCHAR(60);

CREATE UNIQUE INDEX "service_item_price_options_service_item_id_duration_minu_key"
  ON "service_item_price_options"("service_item_id", "duration_minutes", "price_cents");
DROP INDEX "service_item_price_options_service_item_id_duration_minutes_key";

ALTER TABLE "work_record_service_snapshots"
  ADD COLUMN "source_service_price_option_id" UUID,
  ADD COLUMN "price_option_label" VARCHAR(60),
  ADD COLUMN "catalog_price_cents" BIGINT;
