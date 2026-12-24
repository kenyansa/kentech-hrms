-- CreateEnum
CREATE TYPE "leave_unit" AS ENUM ('working_days', 'calendar_days', 'calendar_months');

-- CreateEnum
CREATE TYPE "leave_earned" AS ENUM ('monthly', 'yearly', 'manual', 'per_event', 'no_balance');

-- CreateEnum
CREATE TYPE "leave_joiners" AS ENUM ('share', 'full');

-- CreateEnum
CREATE TYPE "carry_over" AS ENUM ('none', 'limited', 'unlimited');

-- CreateEnum
CREATE TYPE "leave_approval" AS ENUM ('leave', 'leave_hr');

-- CreateEnum
CREATE TYPE "half_day" AS ENUM ('morning', 'afternoon');

-- CreateEnum
CREATE TYPE "leave_state" AS ENUM ('pending', 'approved', 'returned', 'rejected', 'withdrawn', 'cancelled');

-- CreateEnum
CREATE TYPE "ledger_kind" AS ENUM ('opening', 'accrual', 'grant', 'carry_out', 'carry_in', 'taken', 'returned', 'expired', 'adjustment');

-- AlterTable
ALTER TABLE "company" ADD COLUMN     "leave_year_start_month" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "employee" ADD COLUMN     "leave_open_from" DATE;
UPDATE "employee" SET "leave_open_from" = "start_date";
ALTER TABLE "employee" ALTER COLUMN "leave_open_from" SET NOT NULL;

-- CreateTable
CREATE TABLE "leave_type" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "law" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 100,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_policy" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "starts_on" DATE,
    "ended" BOOLEAN NOT NULL DEFAULT false,
    "branch_id" UUID,
    "department_id" UUID,
    "employment_type" "employment_type",
    "priority" INTEGER NOT NULL DEFAULT 0,
    "days" INTEGER NOT NULL,
    "unit" "leave_unit" NOT NULL,
    "earned" "leave_earned" NOT NULL,
    "joiners" "leave_joiners" NOT NULL,
    "pay_bands" JSONB NOT NULL,
    "min_service_months" INTEGER NOT NULL,
    "sex" "sex",
    "carry_over" "carry_over" NOT NULL,
    "carry_max" INTEGER,
    "carry_months" INTEGER,
    "overdraw" INTEGER NOT NULL,
    "half_days" BOOLEAN NOT NULL,
    "notice_days" INTEGER NOT NULL,
    "document_after" INTEGER,
    "approval" "leave_approval" NOT NULL,
    "legal_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_request" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "half" "half_day",
    "days" INTEGER NOT NULL,
    "state" "leave_state" NOT NULL DEFAULT 'pending',
    "note" TEXT,
    "file_id" UUID,
    "requested_by_id" UUID NOT NULL,
    "idempotency_key" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_request_year" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "year_start" DATE NOT NULL,
    "date" DATE NOT NULL,
    "days" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_request_year_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_ledger" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "kind" "ledger_kind" NOT NULL,
    "days" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "expires_on" DATE,
    "item" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "policy_id" UUID,
    "batch_id" UUID,
    "reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_grant_batch" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "days" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "expires_on" DATE,
    "reason" TEXT NOT NULL,
    "people" INTEGER NOT NULL,
    "created_by_id" UUID NOT NULL,
    "idempotency_key" UUID,
    "reversed_at" TIMESTAMPTZ,
    "reversed_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_grant_batch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_type_company_id_id_key" ON "leave_type"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_type_company_id_name_key" ON "leave_type"("company_id", "name");

-- CreateIndex
CREATE INDEX "leave_policy_company_id_type_id_idx" ON "leave_policy"("company_id", "type_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_company_id_id_key" ON "leave_policy"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_policy_company_id_series_id_version_key" ON "leave_policy"("company_id", "series_id", "version");

-- CreateIndex
CREATE INDEX "leave_request_company_id_employee_id_starts_on_idx" ON "leave_request"("company_id", "employee_id", "starts_on");

-- CreateIndex
CREATE INDEX "leave_request_company_id_state_starts_on_idx" ON "leave_request"("company_id", "state", "starts_on");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_company_id_id_key" ON "leave_request"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_company_id_file_id_key" ON "leave_request"("company_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_company_id_idempotency_key_key" ON "leave_request"("company_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_year_company_id_id_key" ON "leave_request_year"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_request_year_company_id_request_id_year_start_key" ON "leave_request_year"("company_id", "request_id", "year_start");

-- CreateIndex
CREATE INDEX "leave_ledger_company_id_batch_id_idx" ON "leave_ledger"("company_id", "batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_ledger_company_id_id_key" ON "leave_ledger"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_ledger_unique_key" ON "leave_ledger"("company_id", "employee_id", "type_id", "item", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "leave_grant_batch_company_id_id_key" ON "leave_grant_batch"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_grant_batch_company_id_idempotency_key_key" ON "leave_grant_batch"("company_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "leave_type" ADD CONSTRAINT "leave_type_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_company_id_type_id_fkey" FOREIGN KEY ("company_id", "type_id") REFERENCES "leave_type"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_company_id_branch_id_fkey" FOREIGN KEY ("company_id", "branch_id") REFERENCES "branch"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_company_id_department_id_fkey" FOREIGN KEY ("company_id", "department_id") REFERENCES "department"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_policy" ADD CONSTRAINT "leave_policy_company_id_created_by_id_fkey" FOREIGN KEY ("company_id", "created_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_company_id_type_id_fkey" FOREIGN KEY ("company_id", "type_id") REFERENCES "leave_type"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_company_id_policy_id_fkey" FOREIGN KEY ("company_id", "policy_id") REFERENCES "leave_policy"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_company_id_file_id_fkey" FOREIGN KEY ("company_id", "file_id") REFERENCES "file"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request" ADD CONSTRAINT "leave_request_company_id_requested_by_id_fkey" FOREIGN KEY ("company_id", "requested_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request_year" ADD CONSTRAINT "leave_request_year_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_request_year" ADD CONSTRAINT "leave_request_year_company_id_request_id_fkey" FOREIGN KEY ("company_id", "request_id") REFERENCES "leave_request"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_type_id_fkey" FOREIGN KEY ("company_id", "type_id") REFERENCES "leave_type"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_policy_id_fkey" FOREIGN KEY ("company_id", "policy_id") REFERENCES "leave_policy"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_batch_id_fkey" FOREIGN KEY ("company_id", "batch_id") REFERENCES "leave_grant_batch"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_ledger" ADD CONSTRAINT "leave_ledger_company_id_created_by_id_fkey" FOREIGN KEY ("company_id", "created_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_grant_batch" ADD CONSTRAINT "leave_grant_batch_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_grant_batch" ADD CONSTRAINT "leave_grant_batch_company_id_type_id_fkey" FOREIGN KEY ("company_id", "type_id") REFERENCES "leave_type"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_grant_batch" ADD CONSTRAINT "leave_grant_batch_company_id_created_by_id_fkey" FOREIGN KEY ("company_id", "created_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_grant_batch" ADD CONSTRAINT "leave_grant_batch_company_id_reversed_by_id_fkey" FOREIGN KEY ("company_id", "reversed_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;



-- Everything below is written by hand.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['leave_type', 'leave_policy', 'leave_request', 'leave_request_year', 'leave_ledger',
                           'leave_grant_batch'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY same_company ON %I TO hrms_app
      USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON leave_type, leave_request, leave_grant_batch TO hrms_app;
-- Replaced when a request is counted again. The ledger keeps what was charged.
GRANT SELECT, INSERT, DELETE ON leave_request_year TO hrms_app;
-- Only added to.
GRANT SELECT, INSERT ON leave_policy, leave_ledger TO hrms_app;

ALTER TABLE company ADD CONSTRAINT company_leave_year CHECK (leave_year_start_month BETWEEN 1 AND 12);
ALTER TABLE leave_policy ADD CONSTRAINT leave_policy_numbers
  CHECK (days >= 0 AND overdraw >= 0 AND notice_days >= 0 AND min_service_months >= 0
         AND carry_max >= 0 AND carry_months >= 0 AND document_after >= 0),
  ADD CONSTRAINT leave_policy_carry CHECK (carry_over <> 'limited' OR carry_max IS NOT NULL);
ALTER TABLE leave_request ADD CONSTRAINT leave_request_dates CHECK (ends_on >= starts_on),
  ADD CONSTRAINT leave_request_half CHECK (half IS NULL OR starts_on = ends_on),
  ADD CONSTRAINT leave_request_days CHECK (days >= 0);
ALTER TABLE leave_ledger ADD CONSTRAINT leave_ledger_sequence CHECK (sequence >= 0),
  ADD CONSTRAINT leave_ledger_reason CHECK (kind NOT IN ('grant', 'adjustment', 'opening') OR reason IS NOT NULL);
ALTER TABLE leave_grant_batch ADD CONSTRAINT leave_grant_batch_days CHECK (days > 0 AND people > 0);

-- One person cannot be away twice at once. Counted in half days, so a morning and an afternoon of
-- the same day do not collide.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE leave_request ADD CONSTRAINT leave_request_no_overlap EXCLUDE USING gist (
  company_id WITH =,
  employee_id WITH =,
  int4range(
    (starts_on - DATE '2000-01-01') * 2 + CASE WHEN half = 'afternoon' THEN 1 ELSE 0 END,
    (ends_on - DATE '2000-01-01') * 2 + CASE WHEN half = 'morning' THEN 1 ELSE 2 END
  ) WITH &&
) WHERE (state IN ('pending', 'approved'));

-- Companies that already exist get what new ones start with: see STARTING_LEAVE in packages/shared.
INSERT INTO leave_type (id, company_id, name, law, is_active, position)
SELECT gen_random_uuid(), c.id, t.name, t.law, t.is_active, t.position
FROM company c CROSS JOIN (VALUES
  ('Annual leave', 'annual', true, 1),
  ('Sick leave', 'sick', true, 2),
  ('Maternity leave', 'maternity', true, 3),
  ('Paternity leave', 'paternity', true, 4),
  ('Pre-adoptive leave', 'pre_adoptive', true, 5),
  ('Compassionate leave', NULL, true, 6),
  ('Study leave', NULL, false, 7),
  ('Unpaid leave', NULL, true, 8)
) AS t (name, law, is_active, position);

INSERT INTO leave_policy (id, company_id, type_id, series_id, version, days, unit, earned, joiners, pay_bands,
  min_service_months, sex, carry_over, carry_months, overdraw, half_days, notice_days, document_after, approval)
SELECT gen_random_uuid(), t.company_id, t.id, gen_random_uuid(), 1, p.days, p.unit::leave_unit, p.earned::leave_earned,
  p.joiners::leave_joiners, p.pay_bands::jsonb, p.min_service_months, p.sex::sex, p.carry_over::carry_over,
  p.carry_months, 0, p.half_days, p.notice_days, p.document_after, p.approval::leave_approval
FROM leave_type t JOIN (VALUES
  ('Annual leave', 2100, 'working_days', 'monthly', 'share', '[{"days":null,"percent":100}]', 0, NULL, 'unlimited', 18, true, 0, NULL::int, 'leave'),
  ('Sick leave', 1400, 'working_days', 'yearly', 'full', '[{"days":7,"percent":100},{"days":null,"percent":50}]', 2, NULL, 'none', NULL, false, 0, 0, 'leave'),
  ('Maternity leave', 300, 'calendar_months', 'per_event', 'full', '[{"days":null,"percent":100}]', 0, 'female', 'none', NULL, false, 7, NULL, 'leave'),
  ('Paternity leave', 1400, 'calendar_days', 'per_event', 'full', '[{"days":null,"percent":100}]', 0, 'male', 'none', NULL, false, 0, NULL, 'leave'),
  ('Pre-adoptive leave', 100, 'calendar_months', 'per_event', 'full', '[{"days":null,"percent":100}]', 0, NULL, 'none', NULL, false, 14, 0, 'leave'),
  ('Compassionate leave', 500, 'working_days', 'yearly', 'full', '[{"days":null,"percent":100}]', 0, NULL, 'none', NULL, false, 0, NULL, 'leave'),
  ('Study leave', 0, 'working_days', 'manual', 'full', '[{"days":null,"percent":100}]', 0, NULL, 'none', NULL, false, 0, NULL, 'leave'),
  ('Unpaid leave', 0, 'working_days', 'no_balance', 'full', '[{"days":null,"percent":0}]', 0, NULL, 'none', NULL, false, 0, NULL, 'leave_hr')
) AS p (name, days, unit, earned, joiners, pay_bands, min_service_months, sex, carry_over, carry_months, half_days,
        notice_days, document_after, approval) ON p.name = t.name;

INSERT INTO workflow_version (id, company_id, kind, version)
SELECT gen_random_uuid(), c.id, k.kind, 1 FROM company c CROSS JOIN (VALUES ('leave'), ('leave_hr')) AS k (kind);
INSERT INTO workflow_step (id, company_id, version_id, position, approver)
SELECT gen_random_uuid(), company_id, id, 1, 'line_manager' FROM workflow_version WHERE kind IN ('leave', 'leave_hr');
INSERT INTO workflow_step (id, company_id, version_id, position, approver, role_id)
SELECT gen_random_uuid(), v.company_id, v.id, 2, 'role', r.id
FROM workflow_version v JOIN role r ON r.company_id = v.company_id AND r.built_in = 'hr_admin'
WHERE v.kind = 'leave_hr';
