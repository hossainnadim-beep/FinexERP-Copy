-- CreateEnum
CREATE TYPE "EstimateStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ItemType" AS ENUM ('SERVICE', 'NON_INVENTORY');

-- AlterEnum
ALTER TYPE "DocumentStatus" ADD VALUE 'NON_POSTING';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentType" ADD VALUE 'INVOICE';
ALTER TYPE "DocumentType" ADD VALUE 'SALES_RECEIPT';
ALTER TYPE "DocumentType" ADD VALUE 'PAYMENT';
ALTER TYPE "DocumentType" ADD VALUE 'CREDIT_NOTE';
ALTER TYPE "DocumentType" ADD VALUE 'REFUND';
ALTER TYPE "DocumentType" ADD VALUE 'ESTIMATE';

-- DropIndex
DROP INDEX "customers_company_id_name_idx";

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "billing_address" TEXT,
ADD COLUMN     "bin" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "is_vat_registered" BOOLEAN,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "terms_id" UUID,
ADD COLUMN     "tin" TEXT,
ADD COLUMN     "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "balance" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "billing_address" TEXT,
ADD COLUMN     "converted_from_id" UUID,
ADD COLUMN     "customer_id" UUID,
ADD COLUMN     "deposit_account_id" UUID,
ADD COLUMN     "due_date" DATE,
ADD COLUMN     "estimate_status" "EstimateStatus",
ADD COLUMN     "message" TEXT,
ADD COLUMN     "payment_method" TEXT,
ADD COLUMN     "reference_no" TEXT,
ADD COLUMN     "terms_id" UUID,
ADD COLUMN     "total" DECIMAL(19,4) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "payment_terms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "due_days" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "payment_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "type" "ItemType" NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "description" TEXT,
    "sales_price" DECIMAL(19,4),
    "income_account_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" UUID,
    "account_id" UUID NOT NULL,
    "description" TEXT,
    "quantity" DECIMAL(19,4) NOT NULL,
    "unit_price" DECIMAL(19,4) NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,

    CONSTRAINT "document_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "source_document_id" UUID NOT NULL,
    "target_document_id" UUID NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "applied_date" DATE NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_terms_company_id_id_key" ON "payment_terms"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_terms_company_id_name_key" ON "payment_terms"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "items_company_id_id_key" ON "items"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "items_company_id_name_key" ON "items"("company_id", "name");

-- CreateIndex
CREATE INDEX "document_lines_company_id_document_id_idx" ON "document_lines"("company_id", "document_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_lines_document_id_line_no_key" ON "document_lines"("document_id", "line_no");

-- CreateIndex
CREATE INDEX "applications_company_id_target_document_id_idx" ON "applications"("company_id", "target_document_id");

-- CreateIndex
CREATE UNIQUE INDEX "applications_source_document_id_target_document_id_key" ON "applications"("source_document_id", "target_document_id");

-- CreateIndex
CREATE UNIQUE INDEX "customers_company_id_name_key" ON "customers"("company_id", "name");

-- CreateIndex
CREATE INDEX "documents_company_id_customer_id_idx" ON "documents"("company_id", "customer_id");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_terms_id_fkey" FOREIGN KEY ("company_id", "terms_id") REFERENCES "payment_terms"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_terms" ADD CONSTRAINT "payment_terms_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "items" ADD CONSTRAINT "items_company_id_income_account_id_fkey" FOREIGN KEY ("company_id", "income_account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_customer_id_fkey" FOREIGN KEY ("company_id", "customer_id") REFERENCES "customers"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_terms_id_fkey" FOREIGN KEY ("company_id", "terms_id") REFERENCES "payment_terms"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_deposit_account_id_fkey" FOREIGN KEY ("company_id", "deposit_account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_converted_from_id_fkey" FOREIGN KEY ("company_id", "converted_from_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_company_id_document_id_fkey" FOREIGN KEY ("company_id", "document_id") REFERENCES "documents"("company_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_company_id_item_id_fkey" FOREIGN KEY ("company_id", "item_id") REFERENCES "items"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_company_id_source_document_id_fkey" FOREIGN KEY ("company_id", "source_document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_company_id_target_document_id_fkey" FOREIGN KEY ("company_id", "target_document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ════════════════════════════════════════════════════════════════════════
-- Hand-written rules for sales documents and settlement
-- ════════════════════════════════════════════════════════════════════════

ALTER TABLE "document_lines"
  ADD CONSTRAINT "document_lines_amounts_check"
    CHECK ("quantity" > 0 AND "unit_price" >= 0 AND "amount" >= 0);

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_total_check" CHECK ("total" >= 0),
  -- an invoice cannot be over-paid; a credit cannot be over-applied
  ADD CONSTRAINT "documents_balance_check" CHECK ("balance" >= 0 AND "balance" <= "total");

ALTER TABLE "applications"
  ADD CONSTRAINT "applications_amount_check" CHECK ("amount" > 0),
  ADD CONSTRAINT "applications_not_self_check" CHECK ("source_document_id" <> "target_document_id");

ALTER TABLE "payment_terms"
  ADD CONSTRAINT "payment_terms_due_days_check" CHECK ("due_days" BETWEEN 0 AND 3650);

-- ── A credit can only be applied to a debit of the SAME customer ─────────
CREATE FUNCTION applications_validate() RETURNS trigger AS $$
DECLARE
  s record;
  t record;
BEGIN
  SELECT type::text AS type, status::text AS status, customer_id INTO s
    FROM documents WHERE id = NEW.source_document_id AND company_id = NEW.company_id;
  SELECT type::text AS type, status::text AS status, customer_id INTO t
    FROM documents WHERE id = NEW.target_document_id AND company_id = NEW.company_id;
  IF s.type IS NULL OR t.type IS NULL THEN
    RAISE EXCEPTION 'Both documents of an application must exist in this company';
  END IF;
  IF s.type NOT IN ('PAYMENT', 'CREDIT_NOTE') THEN
    RAISE EXCEPTION 'Only a payment or a credit note can be applied (got %)', s.type;
  END IF;
  IF t.type NOT IN ('INVOICE', 'REFUND') THEN
    RAISE EXCEPTION 'A credit can only be applied to an invoice or a refund (got %)', t.type;
  END IF;
  IF s.status <> 'POSTED' OR t.status <> 'POSTED' THEN
    RAISE EXCEPTION 'Only posted documents can be applied to each other';
  END IF;
  IF s.customer_id IS DISTINCT FROM t.customer_id THEN
    RAISE EXCEPTION 'A credit can only be applied to a document of the same customer';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER applications_validate_trg
  BEFORE INSERT OR UPDATE ON "applications"
  FOR EACH ROW EXECUTE FUNCTION applications_validate();

-- ── Nothing can be applied beyond its total (checked at COMMIT) ──────────
CREATE FUNCTION applications_check_limits() RETURNS trigger AS $$
DECLARE
  v_applied numeric;
  v_total numeric;
BEGIN
  SELECT coalesce(sum(amount), 0) INTO v_applied FROM applications WHERE target_document_id = NEW.target_document_id;
  SELECT total INTO v_total FROM documents WHERE id = NEW.target_document_id;
  IF v_applied > v_total THEN
    RAISE EXCEPTION 'Amounts applied to a document (%) exceed its total (%)', v_applied, v_total;
  END IF;
  SELECT coalesce(sum(amount), 0) INTO v_applied FROM applications WHERE source_document_id = NEW.source_document_id;
  SELECT total INTO v_total FROM documents WHERE id = NEW.source_document_id;
  IF v_applied > v_total THEN
    RAISE EXCEPTION 'Amounts applied from a credit (%) exceed its total (%)', v_applied, v_total;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER applications_limits_trg
  AFTER INSERT OR UPDATE ON "applications"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION applications_check_limits();

-- ── Tenant isolation (J2) ───────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payment_terms', 'items', 'document_lines', 'applications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON "payment_terms", "items" TO finexerp_app;
-- Document lines and applications describe the CURRENT state of a document
-- and are replaced on edit; the ledger itself stays immutable.
GRANT SELECT, INSERT, UPDATE, DELETE ON "document_lines", "applications" TO finexerp_app;
