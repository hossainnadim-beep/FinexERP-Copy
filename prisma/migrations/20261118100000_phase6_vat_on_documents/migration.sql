-- Phase 6 (Tax) step 2: VAT on invoices, credit notes, receipts, estimates, bills, expenses, cheques and vendor credits.
-- Everything is nullable or defaulted: documents without tax are untouched.

-- CreateEnum
CREATE TYPE "TaxDirection" AS ENUM ('OUTPUT', 'INPUT');

-- AlterTable
ALTER TABLE "document_lines" ADD COLUMN     "tax_code_id" UUID,
ADD COLUMN     "tax_rebatable" BOOLEAN;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "sd_total" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "tax_price_mode" "TaxPriceMode",
ADD COLUMN     "tax_total" DECIMAL(19,4) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "document_tax_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "tax_code_id" UUID NOT NULL,
    "component" "TaxComponent" NOT NULL,
    "direction" "TaxDirection" NOT NULL,
    "sign" SMALLINT NOT NULL,
    "base_amount" DECIMAL(19,4) NOT NULL,
    "rate_applied" DECIMAL(18,8) NOT NULL,
    "basis" "RateBasis" NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "is_rebatable" BOOLEAN NOT NULL,
    "account_id" UUID NOT NULL,
    "tax_date" DATE NOT NULL,

    CONSTRAINT "document_tax_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "document_tax_lines_company_id_tax_date_idx" ON "document_tax_lines"("company_id", "tax_date");

-- CreateIndex
CREATE UNIQUE INDEX "document_tax_lines_document_id_line_no_component_key" ON "document_tax_lines"("document_id", "line_no", "component");

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_company_id_tax_code_id_fkey" FOREIGN KEY ("company_id", "tax_code_id") REFERENCES "tax_codes"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_tax_lines" ADD CONSTRAINT "document_tax_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_tax_lines" ADD CONSTRAINT "document_tax_lines_company_id_document_id_fkey" FOREIGN KEY ("company_id", "document_id") REFERENCES "documents"("company_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_tax_lines" ADD CONSTRAINT "document_tax_lines_company_id_tax_code_id_fkey" FOREIGN KEY ("company_id", "tax_code_id") REFERENCES "tax_codes"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_tax_lines" ADD CONSTRAINT "document_tax_lines_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Integrity rules ─────────────────────────────────────────────────────
ALTER TABLE "document_tax_lines" ADD CONSTRAINT document_tax_lines_values_chk
  CHECK (amount >= 0 AND base_amount >= 0 AND rate_applied >= 0 AND sign IN (1, -1));
ALTER TABLE "documents" ADD CONSTRAINT documents_tax_totals_chk
  CHECK (tax_total >= 0 AND sd_total >= 0 AND tax_total + sd_total <= total);

-- ── Tenant isolation (J2) ───────────────────────────────────────────────
ALTER TABLE "document_tax_lines" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "document_tax_lines"
  USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id());
GRANT SELECT, INSERT, DELETE ON "document_tax_lines" TO finexerp_app;
