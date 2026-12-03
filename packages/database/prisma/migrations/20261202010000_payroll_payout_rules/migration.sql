ALTER TABLE "stores" ADD COLUMN "payroll_payout_rules" JSONB;

ALTER TABLE "payroll_settlement_confirmations"
  ADD COLUMN "payout_channel" TEXT,
  ADD COLUMN "daily_cash_only" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD CONSTRAINT "payroll_payout_channel_valid"
    CHECK ("payout_channel" IS NULL OR "payout_channel" IN ('CASH', 'CHECK')),
  ADD CONSTRAINT "payroll_daily_cash_only_valid"
    CHECK (NOT "daily_cash_only" OR "payout_channel" IS NOT DISTINCT FROM 'CASH');
