-- CreateEnum
CREATE TYPE "claim_state" AS ENUM ('draft', 'submitted', 'returned', 'rejected', 'withdrawn', 'approved', 'paid');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('mpesa', 'bank', 'cash');

-- CreateEnum
CREATE TYPE "report_format" AS ENUM ('xlsx', 'pdf');

-- CreateEnum
CREATE TYPE "report_run_state" AS ENUM ('waiting', 'ready', 'failed');

-- AlterTable
ALTER TABLE "company" ADD COLUMN     "claim_max_age_days" INTEGER NOT NULL DEFAULT 60;

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "email_updates" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "expense_category" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "line_limit" INTEGER,
    "day_limit" INTEGER,
    "month_limit" INTEGER,
    "receipt_above" INTEGER,
    "position" INTEGER NOT NULL DEFAULT 100,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claim" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "client" TEXT,
    "state" "claim_state" NOT NULL DEFAULT 'draft',
    "total" INTEGER NOT NULL DEFAULT 0,
    "approved_total" INTEGER,
    "submitted_at" TIMESTAMPTZ,
    "approved_at" TIMESTAMPTZ,
    "payment_id" UUID,
    "created_by_id" UUID NOT NULL,
    "idempotency_key" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "claim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claim_line" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "approved_amount" INTEGER,
    "cut_reason" TEXT,
    "description" TEXT NOT NULL,
    "file_id" UUID,
    "no_receipt" TEXT,
    "flags" TEXT[],
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "claim_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_batch" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "idempotency_key" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" "payment_method",
    "reference" TEXT,
    "paid_on" DATE,
    "recorded_by_id" UUID,
    "recorded_at" TIMESTAMPTZ,
    "reversed_by_id" UUID,
    "reversed_at" TIMESTAMPTZ,
    "reverse_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_claim" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_claim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "key" TEXT,
    "read_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_outbox" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "to" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "send_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ,
    "failed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_run" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "job" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_report" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_share" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_share_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_run" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "format" "report_format" NOT NULL,
    "state" "report_run_state" NOT NULL DEFAULT 'waiting',
    "rows" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "run_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storage_key" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_run_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_category_company_id_id_key" ON "expense_category"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_category_company_id_name_key" ON "expense_category"("company_id", "name");

-- CreateIndex
CREATE INDEX "claim_company_id_employee_id_idx" ON "claim"("company_id", "employee_id");

-- CreateIndex
CREATE INDEX "claim_company_id_state_idx" ON "claim"("company_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "claim_company_id_id_key" ON "claim"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "claim_company_id_idempotency_key_key" ON "claim"("company_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "claim_line_company_id_claim_id_idx" ON "claim_line"("company_id", "claim_id");

-- CreateIndex
CREATE UNIQUE INDEX "claim_line_company_id_id_key" ON "claim_line"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "claim_line_company_id_file_id_key" ON "claim_line"("company_id", "file_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_batch_company_id_id_key" ON "payment_batch"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_batch_company_id_idempotency_key_key" ON "payment_batch"("company_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payment_company_id_id_key" ON "payment"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_company_id_batch_id_employee_id_key" ON "payment"("company_id", "batch_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_claim_company_id_id_key" ON "payment_claim"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_claim_company_id_payment_id_claim_id_key" ON "payment_claim"("company_id", "payment_id", "claim_id");

-- CreateIndex
CREATE INDEX "notification_company_id_user_id_created_at_idx" ON "notification"("company_id", "user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_company_id_id_key" ON "notification"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_company_id_user_id_key_key" ON "notification"("company_id", "user_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "email_outbox_company_id_id_key" ON "email_outbox"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "job_run_company_id_id_key" ON "job_run"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "job_run_company_id_job_day_key" ON "job_run"("company_id", "job", "day");

-- CreateIndex
CREATE UNIQUE INDEX "saved_report_company_id_id_key" ON "saved_report"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "saved_report_company_id_owner_id_name_key" ON "saved_report"("company_id", "owner_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "report_share_company_id_id_key" ON "report_share"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "report_share_company_id_report_id_role_id_key" ON "report_share"("company_id", "report_id", "role_id");

-- CreateIndex
CREATE INDEX "report_run_company_id_user_id_created_at_idx" ON "report_run"("company_id", "user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_run_company_id_id_key" ON "report_run"("company_id", "id");

-- CreateIndex
CREATE INDEX "file_company_id_sha256_idx" ON "file"("company_id", "sha256");

-- AddForeignKey
ALTER TABLE "expense_category" ADD CONSTRAINT "expense_category_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim" ADD CONSTRAINT "claim_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim" ADD CONSTRAINT "claim_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim" ADD CONSTRAINT "claim_company_id_created_by_id_fkey" FOREIGN KEY ("company_id", "created_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim" ADD CONSTRAINT "claim_company_id_payment_id_fkey" FOREIGN KEY ("company_id", "payment_id") REFERENCES "payment"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim_line" ADD CONSTRAINT "claim_line_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim_line" ADD CONSTRAINT "claim_line_company_id_claim_id_fkey" FOREIGN KEY ("company_id", "claim_id") REFERENCES "claim"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim_line" ADD CONSTRAINT "claim_line_company_id_category_id_fkey" FOREIGN KEY ("company_id", "category_id") REFERENCES "expense_category"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim_line" ADD CONSTRAINT "claim_line_company_id_file_id_fkey" FOREIGN KEY ("company_id", "file_id") REFERENCES "file"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_batch" ADD CONSTRAINT "payment_batch_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_batch" ADD CONSTRAINT "payment_batch_company_id_created_by_id_fkey" FOREIGN KEY ("company_id", "created_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_company_id_batch_id_fkey" FOREIGN KEY ("company_id", "batch_id") REFERENCES "payment_batch"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_company_id_recorded_by_id_fkey" FOREIGN KEY ("company_id", "recorded_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_company_id_reversed_by_id_fkey" FOREIGN KEY ("company_id", "reversed_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_claim" ADD CONSTRAINT "payment_claim_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_claim" ADD CONSTRAINT "payment_claim_company_id_payment_id_fkey" FOREIGN KEY ("company_id", "payment_id") REFERENCES "payment"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_claim" ADD CONSTRAINT "payment_claim_company_id_claim_id_fkey" FOREIGN KEY ("company_id", "claim_id") REFERENCES "claim"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "user"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_run" ADD CONSTRAINT "job_run_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_report" ADD CONSTRAINT "saved_report_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_report" ADD CONSTRAINT "saved_report_company_id_owner_id_fkey" FOREIGN KEY ("company_id", "owner_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_share" ADD CONSTRAINT "report_share_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_share" ADD CONSTRAINT "report_share_company_id_report_id_fkey" FOREIGN KEY ("company_id", "report_id") REFERENCES "saved_report"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_share" ADD CONSTRAINT "report_share_company_id_role_id_fkey" FOREIGN KEY ("company_id", "role_id") REFERENCES "role"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_run" ADD CONSTRAINT "report_run_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_run" ADD CONSTRAINT "report_run_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;



-- Everything below is written by hand.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['expense_category', 'claim', 'claim_line', 'payment_batch', 'payment', 'payment_claim',
                           'notification', 'email_outbox', 'job_run', 'saved_report', 'report_share', 'report_run'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY same_company ON %I TO hrms_app
      USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON expense_category, payment TO hrms_app;
-- Drafts can be deleted. See the trigger below.
GRANT SELECT, INSERT, UPDATE, DELETE ON claim, claim_line TO hrms_app;
-- Only added to.
GRANT SELECT, INSERT ON payment_batch, payment_claim, job_run TO hrms_app;
-- Tidied up by the worker, or by their owner.
GRANT SELECT, INSERT, UPDATE, DELETE ON notification, email_outbox, saved_report, report_run TO hrms_app;
GRANT SELECT, INSERT, DELETE ON report_share TO hrms_app;

ALTER TABLE company ADD CONSTRAINT company_claim_age CHECK (claim_max_age_days BETWEEN 1 AND 3650);
ALTER TABLE expense_category ADD CONSTRAINT expense_category_amounts
  CHECK (line_limit > 0 AND day_limit > 0 AND month_limit > 0 AND receipt_above >= 0);
ALTER TABLE claim ADD CONSTRAINT claim_total CHECK (total >= 0 AND approved_total BETWEEN 0 AND total),
  ADD CONSTRAINT claim_approved CHECK (state NOT IN ('approved', 'paid') OR approved_total IS NOT NULL),
  ADD CONSTRAINT claim_paid CHECK (state <> 'paid' OR payment_id IS NOT NULL);
ALTER TABLE claim_line ADD CONSTRAINT claim_line_amount CHECK (amount > 0),
  ADD CONSTRAINT claim_line_cut CHECK (approved_amount IS NULL
    OR (approved_amount >= 0 AND approved_amount < amount AND cut_reason IS NOT NULL));
ALTER TABLE payment ADD CONSTRAINT payment_amount CHECK (amount > 0),
  ADD CONSTRAINT payment_recorded CHECK (num_nonnulls(method, reference, paid_on, recorded_by_id, recorded_at) IN (0, 5)),
  ADD CONSTRAINT payment_reversed CHECK (num_nonnulls(reversed_by_id, reversed_at, reverse_reason) IN (0, 3));
ALTER TABLE payment_claim ADD CONSTRAINT payment_claim_amount CHECK (amount > 0);

-- One bank or M-Pesa reference pays once. A reversed payment frees its reference, because the
-- usual mistake is recording the right reference against the wrong person.
CREATE UNIQUE INDEX payment_reference_once ON payment (company_id, reference) WHERE reversed_at IS NULL;

CREATE INDEX email_outbox_due ON email_outbox (send_at) WHERE sent_at IS NULL AND failed_at IS NULL;
CREATE INDEX report_run_waiting ON report_run (run_at) WHERE state = 'waiting';

-- Whatever the application does, a claim that was sent stays on record.
CREATE FUNCTION keep_sent_claims() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'hrms_app' AND OLD.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'a claim that was sent cannot be deleted';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER keep_sent_claims BEFORE DELETE ON claim FOR EACH ROW EXECUTE FUNCTION keep_sent_claims();

-- For the worker, which belongs to no company. They give away IDs and time zones, nothing else.
CREATE FUNCTION companies_for_daily_jobs() RETURNS TABLE (company_id uuid, time_zone text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT c.id, c.time_zone FROM company c WHERE c.suspended_at IS NULL ORDER BY c.created_at $$;

CREATE FUNCTION companies_with_emails() RETURNS TABLE (company_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT DISTINCT e.company_id FROM email_outbox e
        WHERE e.sent_at IS NULL AND e.failed_at IS NULL AND e.send_at <= now() $$;

CREATE FUNCTION companies_with_exports() RETURNS TABLE (company_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT DISTINCT r.company_id FROM report_run r WHERE r.state = 'waiting' AND r.run_at <= now() $$;

REVOKE EXECUTE ON FUNCTION companies_for_daily_jobs, companies_with_emails, companies_with_exports FROM PUBLIC;
GRANT EXECUTE ON FUNCTION companies_for_daily_jobs, companies_with_emails, companies_with_exports TO hrms_app;

-- Companies that already exist get what new ones start with: see STARTING_CATEGORIES in packages/shared.
INSERT INTO expense_category (id, company_id, name, receipt_above, position)
SELECT gen_random_uuid(), c.id, t.name, t.receipt_above, t.position
FROM company c CROSS JOIN (VALUES
  ('Fare and taxi', 100000, 1),
  ('Fuel', 0, 2),
  ('Parking', 0, 3),
  ('Meals', 0, 4),
  ('Accommodation', 0, 5),
  ('Airtime and data', 0, 6),
  ('Office supplies', 0, 7),
  ('Client entertainment', 0, 8),
  ('Other', 0, 9)
) AS t (name, receipt_above, position);

INSERT INTO workflow_version (id, company_id, kind, version) SELECT gen_random_uuid(), id, 'claim', 1 FROM company;
INSERT INTO workflow_step (id, company_id, version_id, position, approver)
SELECT gen_random_uuid(), company_id, id, 1, 'line_manager' FROM workflow_version WHERE kind = 'claim';
INSERT INTO workflow_step (id, company_id, version_id, position, approver, role_id)
SELECT gen_random_uuid(), v.company_id, v.id, 2, 'role', r.id
FROM workflow_version v JOIN role r ON r.company_id = v.company_id AND r.built_in = 'finance'
WHERE v.kind = 'claim';
