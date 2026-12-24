-- CreateEnum
CREATE TYPE "employee_status" AS ENUM ('invited', 'probation', 'active', 'suspended', 'notice', 'exited');

-- CreateEnum
CREATE TYPE "employment_type" AS ENUM ('permanent', 'fixed_term', 'casual', 'intern');

-- CreateEnum
CREATE TYPE "sex" AS ENUM ('female', 'male');

-- CreateEnum
CREATE TYPE "leaving_reason" AS ENUM ('resignation', 'redundancy', 'dismissal', 'retirement', 'contract_ended', 'death', 'other');

-- CreateEnum
CREATE TYPE "job_field" AS ENUM ('status', 'branch', 'department', 'job_title', 'manager');

-- CreateEnum
CREATE TYPE "document_visibility" AS ENUM ('employee_and_hr', 'hr_only');

-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('pending', 'verified', 'rejected');

-- CreateEnum
CREATE TYPE "approver_kind" AS ENUM ('line_manager', 'managers_manager', 'role', 'person');

-- CreateEnum
CREATE TYPE "approval_state" AS ENUM ('pending', 'approved', 'rejected', 'returned', 'withdrawn');

-- CreateEnum
CREATE TYPE "approval_action_kind" AS ENUM ('submitted', 'approved', 'rejected', 'returned', 'withdrawn', 'moved');

-- AlterTable
ALTER TABLE "company" ADD COLUMN     "suspended_can_sign_in" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "suspended_earns_leave" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "branch" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "department" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "approved_headcount" INTEGER,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_title" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_title_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_schedule" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "work_days" INTEGER[],
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holiday" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "branch_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holiday_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID,
    "staff_number" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "preferred_name" TEXT,
    "date_of_birth" DATE,
    "sex" "sex",
    "nationality" TEXT,
    "photo_file_id" UUID,
    "work_email" TEXT,
    "work_phone" TEXT,
    "personal_email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "national_id" TEXT,
    "kra_pin" TEXT,
    "nssf_number" TEXT,
    "sha_number" TEXT,
    "payment" TEXT,
    "status" "employee_status" NOT NULL,
    "branch_id" UUID,
    "department_id" UUID,
    "job_title_id" UUID,
    "manager_id" UUID,
    "work_schedule_id" UUID,
    "employment_type" "employment_type" NOT NULL,
    "start_date" DATE NOT NULL,
    "probation_end" DATE,
    "contract_end" DATE,
    "leaving_reason" "leaving_reason",
    "notice_date" DATE,
    "last_day" DATE,
    "leaving_notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_history" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "field" "job_field" NOT NULL,
    "effective_date" DATE NOT NULL,
    "old_value" TEXT,
    "new_value" TEXT,
    "reason" TEXT,
    "changed_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emergency_contact" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "emergency_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "related_person" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "date_of_birth" DATE,
    "phone" TEXT,
    "is_next_of_kin" BOOLEAN NOT NULL DEFAULT false,
    "is_dependant" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "related_person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "beneficiary_version" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "submitted_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "beneficiary_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "beneficiary_share" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "person_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "relationship" TEXT NOT NULL,
    "date_of_birth" DATE,
    "guardian_name" TEXT,
    "guardian_phone" TEXT,
    "share" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "beneficiary_share_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "profile_change" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "fields" TEXT[],
    "changes" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profile_change_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_type" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "required_for" "employment_type"[],
    "expires" BOOLEAN NOT NULL DEFAULT false,
    "visibility" "document_visibility" NOT NULL DEFAULT 'employee_and_hr',
    "about_relative" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "type_id" UUID NOT NULL,
    "person_id" UUID,
    "file_id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "replaced_at" TIMESTAMPTZ,
    "status" "document_status" NOT NULL DEFAULT 'pending',
    "expires_on" DATE,
    "rejection_reason" TEXT,
    "uploaded_by_id" UUID NOT NULL,
    "checked_by_id" UUID,
    "checked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_version" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_version_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_step" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "approver" "approver_kind" NOT NULL,
    "role_id" UUID,
    "user_id" UUID,
    "minimum" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_request" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "subject_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "state" "approval_state" NOT NULL DEFAULT 'pending',
    "step" INTEGER NOT NULL,
    "amount" INTEGER,
    "assignee_id" UUID,
    "waiting_since" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_action" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "step" INTEGER NOT NULL,
    "action" "approval_action_kind" NOT NULL,
    "actor_id" UUID NOT NULL,
    "on_behalf_of_id" UUID,
    "sole_approver" BOOLEAN NOT NULL DEFAULT false,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approver_stand_in" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "stand_in_id" UUID NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approver_stand_in_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branch_company_id_id_key" ON "branch"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_company_id_name_key" ON "branch"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "department_company_id_id_key" ON "department"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "department_company_id_name_key" ON "department"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "job_title_company_id_id_key" ON "job_title"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "job_title_company_id_name_key" ON "job_title"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "work_schedule_company_id_id_key" ON "work_schedule"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "work_schedule_company_id_name_key" ON "work_schedule"("company_id", "name");

-- CreateIndex
CREATE INDEX "holiday_company_id_date_idx" ON "holiday"("company_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "holiday_company_id_id_key" ON "holiday"("company_id", "id");

-- CreateIndex
CREATE INDEX "employee_company_id_manager_id_idx" ON "employee"("company_id", "manager_id");

-- CreateIndex
CREATE INDEX "employee_company_id_department_id_idx" ON "employee"("company_id", "department_id");

-- CreateIndex
CREATE INDEX "employee_company_id_status_idx" ON "employee"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "employee_company_id_id_key" ON "employee"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_company_id_user_id_key" ON "employee"("company_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "employee_company_id_staff_number_key" ON "employee"("company_id", "staff_number");

-- CreateIndex
CREATE INDEX "job_history_company_id_employee_id_field_effective_date_idx" ON "job_history"("company_id", "employee_id", "field", "effective_date");

-- CreateIndex
CREATE UNIQUE INDEX "job_history_company_id_id_key" ON "job_history"("company_id", "id");

-- CreateIndex
CREATE INDEX "emergency_contact_company_id_employee_id_idx" ON "emergency_contact"("company_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "emergency_contact_company_id_id_key" ON "emergency_contact"("company_id", "id");

-- CreateIndex
CREATE INDEX "related_person_company_id_employee_id_idx" ON "related_person"("company_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "related_person_company_id_id_key" ON "related_person"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "beneficiary_version_company_id_id_key" ON "beneficiary_version"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "beneficiary_version_company_id_employee_id_version_key" ON "beneficiary_version"("company_id", "employee_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "beneficiary_share_company_id_id_key" ON "beneficiary_share"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "beneficiary_share_company_id_version_id_person_id_key" ON "beneficiary_share"("company_id", "version_id", "person_id");

-- CreateIndex
CREATE INDEX "profile_change_company_id_employee_id_idx" ON "profile_change"("company_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "profile_change_company_id_id_key" ON "profile_change"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "file_storage_key_key" ON "file"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "file_company_id_id_key" ON "file"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_type_company_id_id_key" ON "document_type"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_type_company_id_name_key" ON "document_type"("company_id", "name");

-- CreateIndex
CREATE INDEX "document_company_id_employee_id_idx" ON "document"("company_id", "employee_id");

-- CreateIndex
CREATE INDEX "document_company_id_status_idx" ON "document"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "document_company_id_id_key" ON "document"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_company_id_series_id_version_key" ON "document"("company_id", "series_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_version_company_id_id_key" ON "workflow_version"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_version_company_id_kind_version_key" ON "workflow_version"("company_id", "kind", "version");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_step_company_id_id_key" ON "workflow_step"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_step_company_id_version_id_position_key" ON "workflow_step"("company_id", "version_id", "position");

-- CreateIndex
CREATE INDEX "approval_request_company_id_state_idx" ON "approval_request"("company_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_company_id_id_key" ON "approval_request"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_company_id_kind_subject_id_key" ON "approval_request"("company_id", "kind", "subject_id");

-- CreateIndex
CREATE INDEX "approval_action_company_id_request_id_idx" ON "approval_action"("company_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_action_company_id_id_key" ON "approval_action"("company_id", "id");

-- CreateIndex
CREATE INDEX "approver_stand_in_company_id_user_id_idx" ON "approver_stand_in"("company_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "approver_stand_in_company_id_id_key" ON "approver_stand_in"("company_id", "id");

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department" ADD CONSTRAINT "department_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department" ADD CONSTRAINT "department_company_id_parent_id_fkey" FOREIGN KEY ("company_id", "parent_id") REFERENCES "department"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_title" ADD CONSTRAINT "job_title_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_schedule" ADD CONSTRAINT "work_schedule_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holiday" ADD CONSTRAINT "holiday_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holiday" ADD CONSTRAINT "holiday_company_id_branch_id_fkey" FOREIGN KEY ("company_id", "branch_id") REFERENCES "branch"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_company_id_photo_file_id_fkey" FOREIGN KEY ("company_id", "photo_file_id") REFERENCES "file"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_company_id_branch_id_fkey" FOREIGN KEY ("company_id", "branch_id") REFERENCES "branch"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_company_id_department_id_fkey" FOREIGN KEY ("company_id", "department_id") REFERENCES "department"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_company_id_job_title_id_fkey" FOREIGN KEY ("company_id", "job_title_id") REFERENCES "job_title"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_company_id_work_schedule_id_fkey" FOREIGN KEY ("company_id", "work_schedule_id") REFERENCES "work_schedule"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee" ADD CONSTRAINT "employee_company_id_manager_id_fkey" FOREIGN KEY ("company_id", "manager_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_history" ADD CONSTRAINT "job_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_history" ADD CONSTRAINT "job_history_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_history" ADD CONSTRAINT "job_history_company_id_changed_by_id_fkey" FOREIGN KEY ("company_id", "changed_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_contact" ADD CONSTRAINT "emergency_contact_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emergency_contact" ADD CONSTRAINT "emergency_contact_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "related_person" ADD CONSTRAINT "related_person_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "related_person" ADD CONSTRAINT "related_person_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiary_version" ADD CONSTRAINT "beneficiary_version_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiary_version" ADD CONSTRAINT "beneficiary_version_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiary_version" ADD CONSTRAINT "beneficiary_version_company_id_submitted_by_id_fkey" FOREIGN KEY ("company_id", "submitted_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiary_share" ADD CONSTRAINT "beneficiary_share_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiary_share" ADD CONSTRAINT "beneficiary_share_company_id_version_id_fkey" FOREIGN KEY ("company_id", "version_id") REFERENCES "beneficiary_version"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "beneficiary_share" ADD CONSTRAINT "beneficiary_share_company_id_person_id_fkey" FOREIGN KEY ("company_id", "person_id") REFERENCES "related_person"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_change" ADD CONSTRAINT "profile_change_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "profile_change" ADD CONSTRAINT "profile_change_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file" ADD CONSTRAINT "file_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file" ADD CONSTRAINT "file_company_id_uploaded_by_id_fkey" FOREIGN KEY ("company_id", "uploaded_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_type" ADD CONSTRAINT "document_type_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_company_id_employee_id_fkey" FOREIGN KEY ("company_id", "employee_id") REFERENCES "employee"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_company_id_type_id_fkey" FOREIGN KEY ("company_id", "type_id") REFERENCES "document_type"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_company_id_person_id_fkey" FOREIGN KEY ("company_id", "person_id") REFERENCES "related_person"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_company_id_file_id_fkey" FOREIGN KEY ("company_id", "file_id") REFERENCES "file"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_company_id_uploaded_by_id_fkey" FOREIGN KEY ("company_id", "uploaded_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document" ADD CONSTRAINT "document_company_id_checked_by_id_fkey" FOREIGN KEY ("company_id", "checked_by_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_version" ADD CONSTRAINT "workflow_version_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_company_id_version_id_fkey" FOREIGN KEY ("company_id", "version_id") REFERENCES "workflow_version"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_company_id_role_id_fkey" FOREIGN KEY ("company_id", "role_id") REFERENCES "role"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_step" ADD CONSTRAINT "workflow_step_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_company_id_requester_id_fkey" FOREIGN KEY ("company_id", "requester_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_company_id_version_id_fkey" FOREIGN KEY ("company_id", "version_id") REFERENCES "workflow_version"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_company_id_assignee_id_fkey" FOREIGN KEY ("company_id", "assignee_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_action" ADD CONSTRAINT "approval_action_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_action" ADD CONSTRAINT "approval_action_company_id_request_id_fkey" FOREIGN KEY ("company_id", "request_id") REFERENCES "approval_request"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_action" ADD CONSTRAINT "approval_action_company_id_actor_id_fkey" FOREIGN KEY ("company_id", "actor_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_action" ADD CONSTRAINT "approval_action_company_id_on_behalf_of_id_fkey" FOREIGN KEY ("company_id", "on_behalf_of_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approver_stand_in" ADD CONSTRAINT "approver_stand_in_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approver_stand_in" ADD CONSTRAINT "approver_stand_in_company_id_user_id_fkey" FOREIGN KEY ("company_id", "user_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approver_stand_in" ADD CONSTRAINT "approver_stand_in_company_id_stand_in_id_fkey" FOREIGN KEY ("company_id", "stand_in_id") REFERENCES "user"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- Everything below is written by hand.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['branch', 'department', 'job_title', 'work_schedule', 'holiday', 'employee', 'job_history',
                           'emergency_contact', 'related_person', 'beneficiary_version', 'beneficiary_share',
                           'profile_change', 'file', 'document_type', 'document', 'workflow_version', 'workflow_step',
                           'approval_request', 'approval_action', 'approver_stand_in'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY same_company ON %I TO hrms_app
      USING (company_id = current_company_id()) WITH CHECK (company_id = current_company_id())', t);
  END LOOP;
END $$;

-- Records that history or approvals name are archived or replaced, never deleted.
GRANT SELECT, INSERT, UPDATE ON branch, department, job_title, work_schedule, employee, related_person,
  document_type, document, profile_change, approval_request TO hrms_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON holiday, emergency_contact, approver_stand_in TO hrms_app;
-- Only added to.
GRANT SELECT, INSERT ON job_history, beneficiary_version, beneficiary_share, file, workflow_version, workflow_step,
  approval_action TO hrms_app;

ALTER TABLE department ADD CONSTRAINT department_not_its_own_parent CHECK (parent_id <> id),
  ADD CONSTRAINT department_headcount CHECK (approved_headcount >= 0);
ALTER TABLE work_schedule ADD CONSTRAINT work_schedule_days
  CHECK (cardinality(work_days) BETWEEN 1 AND 7 AND work_days <@ ARRAY[1, 2, 3, 4, 5, 6, 7]);
CREATE UNIQUE INDEX work_schedule_one_default ON work_schedule (company_id) WHERE is_default;
ALTER TABLE employee ADD CONSTRAINT employee_not_own_manager CHECK (manager_id <> id),
  ADD CONSTRAINT employee_leaving CHECK (status <> 'exited' OR (last_day IS NOT NULL AND leaving_reason IS NOT NULL));
ALTER TABLE beneficiary_share ADD CONSTRAINT beneficiary_share_range CHECK (share BETWEEN 1 AND 10000);
ALTER TABLE file ADD CONSTRAINT file_size CHECK (size BETWEEN 1 AND 10485760);
ALTER TABLE document ADD CONSTRAINT document_rejection CHECK (status <> 'rejected' OR rejection_reason IS NOT NULL);
ALTER TABLE approver_stand_in ADD CONSTRAINT stand_in_dates CHECK (ends_on >= starts_on),
  ADD CONSTRAINT stand_in_someone_else CHECK (stand_in_id <> user_id);
-- One profile change at a time, so two cannot overwrite each other.
CREATE UNIQUE INDEX approval_request_one_profile_change ON approval_request (company_id, requester_id)
  WHERE kind = 'profile_change' AND state IN ('pending', 'returned');
