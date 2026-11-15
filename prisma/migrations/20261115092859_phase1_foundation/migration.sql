-- CreateEnum
CREATE TYPE "OrgRole" AS ENUM ('OWNER', 'STAFF');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'ACCOUNTANT', 'STANDARD', 'VIEW_ONLY');

-- CreateEnum
CREATE TYPE "AccountClass" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "NormalBalance" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "AccountingMethod" AS ENUM ('ACCRUAL', 'CASH');

-- CreateEnum
CREATE TYPE "NumberFormat" AS ENUM ('INTERNATIONAL', 'SOUTH_ASIAN');

-- CreateEnum
CREATE TYPE "ExpenseAnalysis" AS ENUM ('FUNCTION', 'NATURE');

-- CreateEnum
CREATE TYPE "OciPresentation" AS ENUM ('SINGLE_STATEMENT', 'TWO_STATEMENTS');

-- CreateEnum
CREATE TYPE "CashflowClass" AS ENUM ('OPERATING', 'INVESTING', 'FINANCING', 'CASH_EQUIVALENT');

-- CreateEnum
CREATE TYPE "Statement" AS ENUM ('SFP', 'PL', 'OCI');

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "token_hash" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_memberships" (
    "user_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "role" "OrgRole" NOT NULL,

    CONSTRAINT "org_memberships_pkey" PRIMARY KEY ("user_id","organization_id")
);

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "legal_name" TEXT,
    "country_pack" TEXT NOT NULL,
    "home_currency" CHAR(3) NOT NULL,
    "fiscal_year_start_month" SMALLINT NOT NULL,
    "accounting_method" "AccountingMethod" NOT NULL DEFAULT 'ACCRUAL',
    "number_format" "NumberFormat" NOT NULL DEFAULT 'INTERNATIONAL',
    "date_format" TEXT NOT NULL DEFAULT 'DD/MM/YYYY',
    "expense_analysis" "ExpenseAnalysis" NOT NULL DEFAULT 'FUNCTION',
    "oci_presentation" "OciPresentation" NOT NULL DEFAULT 'SINGLE_STATEMENT',
    "interest_paid_class" "CashflowClass" NOT NULL DEFAULT 'OPERATING',
    "interest_received_class" "CashflowClass" NOT NULL DEFAULT 'INVESTING',
    "dividends_received_class" "CashflowClass" NOT NULL DEFAULT 'INVESTING',
    "dividends_paid_class" "CashflowClass" NOT NULL DEFAULT 'FINANCING',
    "address" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "bin" TEXT,
    "etin" TEXT,
    "rjsc_no" TEXT,
    "trade_licence" TEXT,
    "vat_circle" TEXT,
    "tax_circle" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "role" "Role" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_features" (
    "company_id" UUID NOT NULL,
    "feature" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "enabled_from" DATE,
    "disabled_from" DATE,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "company_features_pkey" PRIMARY KEY ("company_id","feature")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "user_id" UUID,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "old_value" JSONB,
    "new_value" JSONB,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_types" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "class" "AccountClass" NOT NULL,
    "normal_balance" "NormalBalance" NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "account_types_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "detail_types" (
    "code" TEXT NOT NULL,
    "account_type_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "default_line_item_code" TEXT NOT NULL,
    "default_is_current" BOOLEAN,
    "default_cashflow_class" "CashflowClass" NOT NULL,
    "default_is_contra" BOOLEAN NOT NULL DEFAULT false,
    "default_expense_nature_code" TEXT,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "detail_types_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "statement_line_items" (
    "code" TEXT NOT NULL,
    "statement" "Statement" NOT NULL,
    "label" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "statement_line_items_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "expense_natures" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "expense_natures_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "account_type_code" TEXT NOT NULL,
    "detail_type_code" TEXT NOT NULL,
    "parent_id" UUID,
    "currency" CHAR(3) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_contra" BOOLEAN NOT NULL DEFAULT false,
    "system_role" TEXT,
    "line_item_code" TEXT NOT NULL,
    "is_current" BOOLEAN,
    "expense_nature_code" TEXT,
    "cashflow_class" "CashflowClass" NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "companies_organization_id_idx" ON "companies"("organization_id");

-- CreateIndex
CREATE INDEX "memberships_company_id_idx" ON "memberships"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_user_id_company_id_key" ON "memberships"("user_id", "company_id");

-- CreateIndex
CREATE INDEX "audit_log_company_id_at_idx" ON "audit_log"("company_id", "at");

-- CreateIndex
CREATE INDEX "audit_log_company_id_entity_type_entity_id_idx" ON "audit_log"("company_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "accounts_company_id_account_type_code_idx" ON "accounts"("company_id", "account_type_code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_company_id_code_key" ON "accounts"("company_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_company_id_id_key" ON "accounts"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_company_id_system_role_key" ON "accounts"("company_id", "system_role");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_memberships" ADD CONSTRAINT "org_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_memberships" ADD CONSTRAINT "org_memberships_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_features" ADD CONSTRAINT "company_features_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "detail_types" ADD CONSTRAINT "detail_types_account_type_code_fkey" FOREIGN KEY ("account_type_code") REFERENCES "account_types"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "detail_types" ADD CONSTRAINT "detail_types_default_line_item_code_fkey" FOREIGN KEY ("default_line_item_code") REFERENCES "statement_line_items"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "detail_types" ADD CONSTRAINT "detail_types_default_expense_nature_code_fkey" FOREIGN KEY ("default_expense_nature_code") REFERENCES "expense_natures"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_account_type_code_fkey" FOREIGN KEY ("account_type_code") REFERENCES "account_types"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_detail_type_code_fkey" FOREIGN KEY ("detail_type_code") REFERENCES "detail_types"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_line_item_code_fkey" FOREIGN KEY ("line_item_code") REFERENCES "statement_line_items"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_expense_nature_code_fkey" FOREIGN KEY ("expense_nature_code") REFERENCES "expense_natures"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_company_id_parent_id_fkey" FOREIGN KEY ("company_id", "parent_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ════════════════════════════════════════════════════════════════════════
-- Hand-written rules below (not expressible in the Prisma schema)
-- ════════════════════════════════════════════════════════════════════════

-- ── Value checks ────────────────────────────────────────────────────────
ALTER TABLE "companies"
  ADD CONSTRAINT "companies_fiscal_year_start_month_check"
    CHECK ("fiscal_year_start_month" BETWEEN 1 AND 12),
  ADD CONSTRAINT "companies_cashflow_policy_check"
    CHECK ("interest_paid_class" <> 'CASH_EQUIVALENT'
       AND "interest_received_class" <> 'CASH_EQUIVALENT'
       AND "dividends_received_class" <> 'CASH_EQUIVALENT'
       AND "dividends_paid_class" <> 'CASH_EQUIVALENT');

ALTER TABLE "accounts"
  ADD CONSTRAINT "accounts_not_own_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id"),
  ADD CONSTRAINT "accounts_code_not_blank_check" CHECK (btrim("code") <> ''),
  ADD CONSTRAINT "accounts_name_not_blank_check" CHECK (btrim("name") <> '');

-- ── System accounts can never be deleted or deactivated (CLAUDE.md D3) ──
CREATE FUNCTION accounts_protect_system() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.system_role IS NOT NULL THEN
      RAISE EXCEPTION 'System account "%" cannot be deleted', OLD.name
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.system_role IS NOT NULL THEN
    IF NEW.is_active = false THEN
      RAISE EXCEPTION 'System account "%" cannot be deactivated', OLD.name
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.system_role IS DISTINCT FROM OLD.system_role
       OR NEW.account_type_code <> OLD.account_type_code
       OR NEW.company_id <> OLD.company_id THEN
      RAISE EXCEPTION 'The role and type of system account "%" cannot be changed', OLD.name
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER accounts_protect_system_trg
  BEFORE UPDATE OR DELETE ON "accounts"
  FOR EACH ROW EXECUTE FUNCTION accounts_protect_system();

-- ── Audit log is append-only (CLAUDE.md A7) ─────────────────────────────
CREATE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_append_only_trg
  BEFORE UPDATE OR DELETE ON "audit_log"
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

-- ── Tenant isolation: Row-Level Security (CLAUDE.md J2) ─────────────────
-- The app sets  app.company_id  for the current transaction (see src/lib/db.ts).
-- A company-owned row is visible / writable only when its company_id matches.
-- With no company set, these tables return nothing at all.
CREATE FUNCTION app_current_company_id() RETURNS uuid AS $$
  SELECT nullif(current_setting('app.company_id', true), '')::uuid
$$ LANGUAGE sql STABLE;

ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounts"
  USING ("company_id" = app_current_company_id())
  WITH CHECK ("company_id" = app_current_company_id());

ALTER TABLE "company_features" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "company_features"
  USING ("company_id" = app_current_company_id())
  WITH CHECK ("company_id" = app_current_company_id());

ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "audit_log"
  USING ("company_id" = app_current_company_id())
  WITH CHECK ("company_id" = app_current_company_id());

-- ── Privileges for the restricted application role ──────────────────────
-- (role is created by scripts/db-setup.sh; it is not a superuser and cannot bypass RLS)
GRANT USAGE ON SCHEMA public TO finexerp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "organizations", "users", "sessions", "org_memberships", "companies", "memberships",
  "company_features", "accounts"
  TO finexerp_app;
GRANT SELECT, INSERT ON "audit_log" TO finexerp_app;
GRANT SELECT ON "account_types", "detail_types", "statement_line_items", "expense_natures"
  TO finexerp_app;
