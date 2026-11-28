-- Phase 6 Steps 4 & 5: Treasury Challans & Tax Period Settlements

-- CreateEnum
CREATE TYPE "ChallanTaxType" AS ENUM ('VAT', 'VDS', 'TDS', 'SD');

-- CreateEnum
CREATE TYPE "ChallanStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'VERIFIED', 'VOID');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('DRAFT', 'FINALIZED', 'SETTLED');

-- AlterTable
ALTER TABLE "tax_certificates" ADD COLUMN "challan_id" UUID;

-- CreateTable
CREATE TABLE "treasury_challans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "challan_no" TEXT NOT NULL,
    "challan_date" DATE NOT NULL,
    "bank_name" TEXT NOT NULL,
    "branch_name" TEXT,
    "district" TEXT,
    "economic_code" TEXT NOT NULL,
    "tax_type" "ChallanTaxType" NOT NULL,
    "tax_period" TEXT NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "description" TEXT,
    "status" "ChallanStatus" NOT NULL DEFAULT 'SUBMITTED',
    "document_id" UUID,
    "settlement_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "treasury_challans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_period_settlements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tax_period" TEXT NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "output_vat" DECIMAL(19,4) NOT NULL,
    "output_sd" DECIMAL(19,4) NOT NULL,
    "input_rebatable_vat" DECIMAL(19,4) NOT NULL,
    "increasing_adjustment" DECIMAL(19,4) NOT NULL,
    "decreasing_adjustment" DECIMAL(19,4) NOT NULL,
    "net_vat_payable" DECIMAL(19,4) NOT NULL,
    "closing_tax_credit" DECIMAL(19,4) NOT NULL,
    "status" "SettlementStatus" NOT NULL DEFAULT 'DRAFT',
    "journal_entry_id" UUID,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_period_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "treasury_challans_company_id_id_key" ON "treasury_challans"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "treasury_challans_company_id_challan_no_tax_type_key" ON "treasury_challans"("company_id", "challan_no", "tax_type");

-- CreateIndex
CREATE INDEX "treasury_challans_company_id_tax_period_idx" ON "treasury_challans"("company_id", "tax_period");

-- CreateIndex
CREATE UNIQUE INDEX "tax_period_settlements_company_id_id_key" ON "tax_period_settlements"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_period_settlements_company_id_tax_period_key" ON "tax_period_settlements"("company_id", "tax_period");

-- AddForeignKey
ALTER TABLE "treasury_challans" ADD CONSTRAINT "treasury_challans_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_period_settlements" ADD CONSTRAINT "tax_period_settlements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treasury_challans" ADD CONSTRAINT "treasury_challans_company_id_settlement_id_fkey" FOREIGN KEY ("company_id", "settlement_id") REFERENCES "tax_period_settlements"("company_id", "id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_certificates" ADD CONSTRAINT "tax_certificates_company_id_challan_id_fkey" FOREIGN KEY ("company_id", "challan_id") REFERENCES "treasury_challans"("company_id", "id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- Integrity constraints
ALTER TABLE "treasury_challans" ADD CONSTRAINT "treasury_challans_amount_chk" CHECK (amount > 0);

ALTER TABLE "tax_period_settlements" ADD CONSTRAINT "tax_period_settlements_amounts_chk" CHECK (
  output_vat >= 0 AND output_sd >= 0 AND input_rebatable_vat >= 0 AND
  increasing_adjustment >= 0 AND decreasing_adjustment >= 0 AND
  net_vat_payable >= 0 AND closing_tax_credit >= 0
);

-- Tenant isolation (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['treasury_challans', 'tax_period_settlements'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON "treasury_challans", "tax_period_settlements" TO finexerp_app;
