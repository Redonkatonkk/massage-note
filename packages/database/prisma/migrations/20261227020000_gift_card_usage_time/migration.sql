ALTER TABLE "payment_breakdowns" ADD COLUMN "gift_card_used_at" TIMESTAMPTZ(3);

UPDATE "payment_breakdowns"
SET "gift_card_used_at" = "confirmed_at"
WHERE "gift_card_serial_number" IS NOT NULL AND "confirmed_at" IS NOT NULL;
