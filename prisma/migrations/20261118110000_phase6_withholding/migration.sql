-- Phase 6 (Tax) step 3: VDS and TDS/AIT withholding, certificates. OPTIONAL: nothing here is used unless the VDS or Income tax withholding switch is on.

-- CreateEnum
CREATE TYPE "WithholdingKind" AS ENUM ('VDS', 'TDS');

-- CreateEnum
CREATE TYPE "WithholdingDirection" AS ENUM ('DEDUCTED_BY_US', 'DEDUCTED_FROM_US');

-- CreateEnum
CREATE TYPE "WithholdingBase" AS ENUM ('VAT_AMOUNT', 'NET_VALUE', 'GROSS_PAYMENT');

-- CreateEnum
CREATE TYPE "CertificateStatus" AS ENUM ('OUTSTANDING', 'COMPLETE', 'VOID');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "withholding_category_id" UUID;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "withholding_total" DECIMAL(19,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "has_return_proof" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "tds_category_id" UUID,
ADD COLUMN     "vds_category_id" UUID;

-- CreateTable
CREATE TABLE "withholding_categories" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "kind" "WithholdingKind" NOT NULL,
    "name" TEXT NOT NULL,
    "base" "WithholdingBase" NOT NULL,
    "legal_ref" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "withholding_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "withholding_rates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "rate" DECIMAL(18,8) NOT NULL,
    "rate_no_return" DECIMAL(18,8),
    "threshold" DECIMAL(19,4),
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "legal_ref" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "withholding_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "withholdings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "payment_document_id" UUID NOT NULL,
    "payment_version" INTEGER NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT true,
    "target_document_id" UUID NOT NULL,
    "kind" "WithholdingKind" NOT NULL,
    "direction" "WithholdingDirection" NOT NULL,
    "vendor_id" UUID,
    "customer_id" UUID,
    "category_id" UUID,
    "base_amount" DECIMAL(19,4) NOT NULL,
    "rate_applied" DECIMAL(18,8) NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "account_id" UUID NOT NULL,
    "tax_date" DATE NOT NULL,

    CONSTRAINT "withholdings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_certificates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "withholding_id" UUID NOT NULL,
    "status" "CertificateStatus" NOT NULL DEFAULT 'OUTSTANDING',
    "certificate_no" TEXT,
    "issue_date" DATE,
    "challan_no" TEXT,
    "challan_date" DATE,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ,

    CONSTRAINT "tax_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "withholding_categories_company_id_id_key" ON "withholding_categories"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "withholding_categories_company_id_kind_name_key" ON "withholding_categories"("company_id", "kind", "name");

-- CreateIndex
CREATE INDEX "withholding_rates_company_id_category_id_effective_from_idx" ON "withholding_rates"("company_id", "category_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "withholding_rates_company_id_id_key" ON "withholding_rates"("company_id", "id");

-- CreateIndex
CREATE INDEX "withholdings_company_id_tax_date_idx" ON "withholdings"("company_id", "tax_date");

-- CreateIndex
CREATE UNIQUE INDEX "withholdings_company_id_id_key" ON "withholdings"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "withholdings_payment_document_id_payment_version_target_doc_key" ON "withholdings"("payment_document_id", "payment_version", "target_document_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "tax_certificates_withholding_id_key" ON "tax_certificates"("withholding_id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_certificates_company_id_id_key" ON "tax_certificates"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_certificates_company_id_withholding_id_key" ON "tax_certificates"("company_id", "withholding_id");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_withholding_category_id_fkey" FOREIGN KEY ("company_id", "withholding_category_id") REFERENCES "withholding_categories"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_company_id_tds_category_id_fkey" FOREIGN KEY ("company_id", "tds_category_id") REFERENCES "withholding_categories"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_company_id_vds_category_id_fkey" FOREIGN KEY ("company_id", "vds_category_id") REFERENCES "withholding_categories"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "withholding_categories" ADD CONSTRAINT "withholding_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholding_rates" ADD CONSTRAINT "withholding_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholding_rates" ADD CONSTRAINT "withholding_rates_company_id_category_id_fkey" FOREIGN KEY ("company_id", "category_id") REFERENCES "withholding_categories"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_company_id_payment_document_id_fkey" FOREIGN KEY ("company_id", "payment_document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_company_id_target_document_id_fkey" FOREIGN KEY ("company_id", "target_document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_company_id_vendor_id_fkey" FOREIGN KEY ("company_id", "vendor_id") REFERENCES "vendors"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_company_id_customer_id_fkey" FOREIGN KEY ("company_id", "customer_id") REFERENCES "customers"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_company_id_category_id_fkey" FOREIGN KEY ("company_id", "category_id") REFERENCES "withholding_categories"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "tax_certificates" ADD CONSTRAINT "tax_certificates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_certificates" ADD CONSTRAINT "tax_certificates_company_id_withholding_id_fkey" FOREIGN KEY ("company_id", "withholding_id") REFERENCES "withholdings"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ── Integrity rules ─────────────────────────────────────────────────────
ALTER TABLE "withholding_rates" ADD CONSTRAINT withholding_rates_values_chk
  CHECK (rate >= 0 AND rate <= 100 AND (rate_no_return IS NULL OR (rate_no_return >= 0 AND rate_no_return <= 100))
         AND (threshold IS NULL OR threshold >= 0)
         AND (effective_to IS NULL OR effective_to >= effective_from));
ALTER TABLE "withholdings" ADD CONSTRAINT withholdings_values_chk
  CHECK (amount >= 0 AND base_amount >= 0 AND rate_applied >= 0
         AND ((direction = 'DEDUCTED_BY_US' AND vendor_id IS NOT NULL AND customer_id IS NULL)
           OR (direction = 'DEDUCTED_FROM_US' AND customer_id IS NOT NULL AND vendor_id IS NULL)));
ALTER TABLE "documents" ADD CONSTRAINT documents_withholding_total_chk
  CHECK (withholding_total >= 0 AND withholding_total <= total);
ALTER TABLE "tax_certificates" ADD CONSTRAINT tax_certificates_complete_chk
  CHECK (status <> 'COMPLETE' OR (certificate_no IS NOT NULL AND issue_date IS NOT NULL));

-- Rate dates of one category never overlap, so the rate on any date is unambiguous.
CREATE OR REPLACE FUNCTION withholding_rates_validate() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM withholding_rates r
    WHERE r.company_id = NEW.company_id AND r.category_id = NEW.category_id AND r.id <> NEW.id
      AND daterange(r.effective_from, r.effective_to, '[]') && daterange(NEW.effective_from, NEW.effective_to, '[]')
  ) THEN
    RAISE EXCEPTION 'Rate dates overlap an existing rate of this withholding category';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER withholding_rates_validate_trg
  BEFORE INSERT OR UPDATE ON "withholding_rates"
  FOR EACH ROW EXECUTE FUNCTION withholding_rates_validate();

-- A deduction belongs to a payment and a bill / invoice of the same party; once recorded only
-- its is_current flag can change (a payment edit supersedes it). Never deleted (no DELETE grant).
CREATE OR REPLACE FUNCTION withholdings_guard() RETURNS trigger AS $$
DECLARE
  p RECORD;
  t RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.payment_document_id <> OLD.payment_document_id
       OR NEW.payment_version <> OLD.payment_version OR NEW.target_document_id <> OLD.target_document_id
       OR NEW.kind <> OLD.kind OR NEW.direction <> OLD.direction OR NEW.amount <> OLD.amount
       OR NEW.base_amount <> OLD.base_amount OR NEW.rate_applied <> OLD.rate_applied OR NEW.account_id <> OLD.account_id
       OR NEW.vendor_id IS DISTINCT FROM OLD.vendor_id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
      RAISE EXCEPTION 'A recorded deduction cannot be changed; edit the payment instead';
    END IF;
    RETURN NEW;
  END IF;
  SELECT type, vendor_id, customer_id INTO p FROM documents WHERE company_id = NEW.company_id AND id = NEW.payment_document_id;
  SELECT type, vendor_id, customer_id INTO t FROM documents WHERE company_id = NEW.company_id AND id = NEW.target_document_id;
  IF NEW.direction = 'DEDUCTED_BY_US' THEN
    IF p.type <> 'BILL_PAYMENT' OR t.type <> 'BILL' OR p.vendor_id IS DISTINCT FROM NEW.vendor_id OR t.vendor_id IS DISTINCT FROM NEW.vendor_id THEN
      RAISE EXCEPTION 'A deduction by us must come from a bill payment applied to that vendor''s bill';
    END IF;
  ELSE
    IF p.type <> 'PAYMENT' OR t.type <> 'INVOICE' OR p.customer_id IS DISTINCT FROM NEW.customer_id OR t.customer_id IS DISTINCT FROM NEW.customer_id THEN
      RAISE EXCEPTION 'A deduction from us must come from a customer payment applied to that customer''s invoice';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER withholdings_guard_trg
  BEFORE INSERT OR UPDATE ON "withholdings"
  FOR EACH ROW EXECUTE FUNCTION withholdings_guard();

-- ── Tenant isolation (J2) ───────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['withholding_categories', 'withholding_rates', 'withholdings', 'tax_certificates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON "withholding_categories", "withholdings", "tax_certificates" TO finexerp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "withholding_rates" TO finexerp_app;
