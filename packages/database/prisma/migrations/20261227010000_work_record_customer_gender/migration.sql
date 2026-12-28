CREATE TYPE "WorkRecordCustomerGender" AS ENUM ('MALE', 'FEMALE');

ALTER TABLE "work_records"
  ADD COLUMN "customer_gender" "WorkRecordCustomerGender",
  ADD CONSTRAINT "work_records_placeholder_customer_gender_empty"
    CHECK (status <> 'PLACEHOLDER' OR customer_gender IS NULL);
