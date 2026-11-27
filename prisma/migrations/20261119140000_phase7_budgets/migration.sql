-- Phase 7 step 7: Budgets and BudgetLines (CLAUDE.md).

CREATE TABLE "budgets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "fiscal_year" INTEGER NOT NULL,
    "class_id" UUID,
    "location_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "budgets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "budgets_company_id_id_key" UNIQUE ("company_id", "id")
);

CREATE UNIQUE INDEX "budgets_company_id_fiscal_year_name_key" ON "budgets"("company_id", "fiscal_year", "name");
CREATE INDEX "budgets_company_id_fiscal_year_idx" ON "budgets"("company_id", "fiscal_year");

ALTER TABLE "budgets" ADD CONSTRAINT "budgets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_company_id_class_id_fkey" FOREIGN KEY ("company_id", "class_id") REFERENCES "classes"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_company_id_location_id_fkey" FOREIGN KEY ("company_id", "location_id") REFERENCES "locations"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "budget_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "budget_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "month" INTEGER NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL DEFAULT 0,

    CONSTRAINT "budget_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "budget_lines_company_id_id_key" UNIQUE ("company_id", "id")
);

CREATE UNIQUE INDEX "budget_lines_budget_id_account_id_month_key" ON "budget_lines"("budget_id", "account_id", "month");
CREATE INDEX "budget_lines_company_id_budget_id_idx" ON "budget_lines"("company_id", "budget_id");

ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_company_id_budget_id_fkey" FOREIGN KEY ("company_id", "budget_id") REFERENCES "budgets"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "budget_lines" ADD CONSTRAINT "budget_lines_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Grants
GRANT SELECT, INSERT, UPDATE, DELETE ON "budgets" TO finexerp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "budget_lines" TO finexerp_app;

-- RLS
ALTER TABLE "budgets" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "budgets" USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());

ALTER TABLE "budget_lines" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "budget_lines" USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
