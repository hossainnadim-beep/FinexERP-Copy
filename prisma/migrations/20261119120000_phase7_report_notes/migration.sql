-- Phase 7 step 5b: free-text accounting policy notes and general notes printed with IFRS statements.

CREATE TABLE "report_notes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "fiscal_year_end" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "report_notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "report_notes_company_id_fiscal_year_end_idx" ON "report_notes"("company_id", "fiscal_year_end");

ALTER TABLE "report_notes" ADD CONSTRAINT "report_notes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

GRANT SELECT, INSERT, UPDATE, DELETE ON "report_notes" TO finexerp_app;

-- Tenant isolation (J2)
ALTER TABLE "report_notes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "report_notes" USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
