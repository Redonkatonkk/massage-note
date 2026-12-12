ALTER TABLE "payroll_settlement_confirmations"
  ADD COLUMN "from_cash_handoff" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "payroll_confirmation_cash_handoff_check"
    CHECK (NOT "from_cash_handoff" OR ("daily_cash_only" AND "amount_based" AND "payout_channel" IS NOT DISTINCT FROM 'CASH'));
