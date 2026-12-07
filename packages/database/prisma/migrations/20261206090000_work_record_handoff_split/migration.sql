ALTER TABLE "work_records"
  ADD COLUMN "handoff_recipient_membership_id" UUID,
  ADD COLUMN "handoff_amount_cents" BIGINT,
  ADD COLUMN "handoff_paid_business_date" DATE,
  ADD COLUMN "handoff_from_drawer" BOOLEAN,
  ADD CONSTRAINT "work_records_handoff_recipient_fkey" FOREIGN KEY ("handoff_recipient_membership_id")
    REFERENCES "store_memberships" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "work_records_handoff_split_check" CHECK (
    (num_nonnulls("handoff_recipient_membership_id", "handoff_amount_cents", "handoff_paid_business_date", "handoff_from_drawer") = 0)
    OR
    (num_nonnulls("handoff_recipient_membership_id", "handoff_amount_cents", "handoff_paid_business_date", "handoff_from_drawer") = 4
      AND "status" = 'CONFIRMED'
      AND "handoff_recipient_membership_id" <> "employee_membership_id"
      AND "handoff_amount_cents" BETWEEN 1 AND 9007199254740991)
  );

CREATE INDEX "work_records_handoff_paid_idx" ON "work_records" ("store_id", "handoff_paid_business_date");
CREATE INDEX "work_records_handoff_recipient_idx" ON "work_records" ("store_id", "handoff_recipient_membership_id", "business_date");
