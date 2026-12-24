-- CreateEnum
CREATE TYPE "frequency" AS ENUM ('daily', 'weekly', 'monthly', 'last_working_day');

-- AlterTable
ALTER TABLE "email_outbox" ADD COLUMN     "attachment_id" UUID;

-- AlterTable
ALTER TABLE "report_run" ADD COLUMN     "schedule_id" UUID;

-- CreateTable
CREATE TABLE "report_schedule" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "standard_key" TEXT,
    "saved_id" UUID,
    "changes" JSONB NOT NULL DEFAULT '{}',
    "format" "report_format" NOT NULL,
    "frequency" "frequency" NOT NULL,
    "weekday" INTEGER NOT NULL,
    "month_day" INTEGER NOT NULL,
    "time" TEXT NOT NULL,
    "next_run_at" TIMESTAMPTZ,
    "pause_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_recipient" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedule_recipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "heartbeat" (
    "name" TEXT NOT NULL,
    "beat_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "heartbeat_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "report_schedule_company_id_owner_id_idx" ON "report_schedule"("company_id", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_schedule_company_id_id_key" ON "report_schedule"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "schedule_recipient_company_id_schedule_id_user_id_key" ON "schedule_recipient"("company_id", "schedule_id", "user_id");

-- CreateIndex
CREATE INDEX "report_run_company_id_schedule_id_created_at_idx" ON "report_run"("company_id", "schedule_id", "created_at");

-- AddForeignKey
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_company_id_attachment_id_fkey" FOREIGN KEY ("company_id", "attachment_id") REFERENCES "report_run"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_run" ADD CONSTRAINT "report_run_company_id_schedule_id_fkey" FOREIGN KEY ("company_id", "schedule_id") REFERENCES "report_schedule"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedule" ADD CONSTRAINT "report_schedule_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedule" ADD CONSTRAINT "report_schedule_company_id_owner_id_fkey" FOREIGN KEY ("company_id", "owner_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedule" ADD CONSTRAINT "report_schedule_company_id_saved_id_fkey" FOREIGN KEY ("company_id", "saved_id") REFERENCES "saved_report"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_recipient" ADD CONSTRAINT "schedule_recipient_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_recipient" ADD CONSTRAINT "schedule_recipient_company_id_schedule_id_fkey" FOREIGN KEY ("company_id", "schedule_id") REFERENCES "report_schedule"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_recipient" ADD CONSTRAINT "schedule_recipient_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Everything below is written by hand.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['report_schedule', 'schedule_recipient'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY same_company ON %I TO hrms_app
      USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON report_schedule TO hrms_app;
GRANT SELECT, INSERT, DELETE ON schedule_recipient TO hrms_app;
GRANT SELECT, INSERT, UPDATE ON heartbeat TO hrms_app;

ALTER TABLE report_schedule
  ADD CONSTRAINT report_schedule_report CHECK (num_nonnulls(standard_key, saved_id) = 1),
  ADD CONSTRAINT report_schedule_days CHECK (weekday BETWEEN 1 AND 7 AND month_day BETWEEN 1 AND 28),
  ADD CONSTRAINT report_schedule_time CHECK (time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CONSTRAINT report_schedule_paused CHECK (pause_reason IS NULL OR next_run_at IS NULL);
CREATE INDEX report_schedule_due ON report_schedule (next_run_at);

-- For the worker, like the ones before it.
CREATE FUNCTION companies_with_schedules() RETURNS TABLE (company_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT DISTINCT s.company_id FROM report_schedule s JOIN company c ON c.id = s.company_id
        WHERE s.next_run_at <= now() AND c.suspended_at IS NULL $$;

-- For the health check. A time, and nothing about whose email it is.
CREATE FUNCTION oldest_waiting_email() RETURNS timestamptz
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT min(e.created_at) FROM email_outbox e WHERE e.sent_at IS NULL AND e.failed_at IS NULL $$;

REVOKE EXECUTE ON FUNCTION companies_with_schedules, oldest_waiting_email FROM PUBLIC;
GRANT EXECUTE ON FUNCTION companies_with_schedules, oldest_waiting_email TO hrms_app;
