-- Phase 7 step 5: saved report customisations (CLAUDE.md H2). Settings only, never figures.

CREATE TABLE "saved_reports" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "report_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "keep_dates" BOOLEAN NOT NULL DEFAULT false,
    "is_shared" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "saved_reports_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "saved_reports_company_id_created_by_report_key_name_key" ON "saved_reports"("company_id", "created_by", "report_key", "name");
CREATE INDEX "saved_reports_company_id_report_key_idx" ON "saved_reports"("company_id", "report_key");

ALTER TABLE "saved_reports" ADD CONSTRAINT "saved_reports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "saved_reports" TO finexerp_app;

-- Tenant isolation (J2)
ALTER TABLE "saved_reports" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "saved_reports" USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
