ALTER TABLE "work_records" ADD COLUMN "customer_gender" TEXT
  CONSTRAINT "work_records_customer_gender_valid"
  CHECK (customer_gender IS NULL OR (customer_gender IN ('MALE', 'FEMALE') AND status <> 'PLACEHOLDER'));
