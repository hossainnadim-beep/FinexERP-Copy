-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentType" ADD VALUE 'BILL';
ALTER TYPE "DocumentType" ADD VALUE 'BILL_PAYMENT';
ALTER TYPE "DocumentType" ADD VALUE 'EXPENSE';
ALTER TYPE "DocumentType" ADD VALUE 'CHEQUE';
ALTER TYPE "DocumentType" ADD VALUE 'VENDOR_CREDIT';

-- DropIndex
DROP INDEX "vendors_company_id_name_idx";

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "vendor_id" UUID;

-- AlterTable
ALTER TABLE "vendors" ADD COLUMN     "address" TEXT,
ADD COLUMN     "bin" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "is_vat_registered" BOOLEAN,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "terms_id" UUID,
ADD COLUMN     "tin" TEXT,
ADD COLUMN     "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE UNIQUE INDEX "vendors_company_id_name_key" ON "vendors"("company_id", "name");

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_company_id_terms_id_fkey" FOREIGN KEY ("company_id", "terms_id") REFERENCES "payment_terms"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_vendor_id_fkey" FOREIGN KEY ("company_id", "vendor_id") REFERENCES "vendors"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ════════════════════════════════════════════════════════════════════════
-- Hand-written rules for purchases
-- ════════════════════════════════════════════════════════════════════════

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_one_party_check" CHECK ("customer_id" IS NULL OR "vendor_id" IS NULL);

-- Applications now cover both sides:
--   sales:     payment / credit note        → invoice / refund   (same customer)
--   purchases: bill payment / vendor credit → bill               (same vendor)
CREATE OR REPLACE FUNCTION applications_validate() RETURNS trigger AS $$
DECLARE
  s record;
  t record;
BEGIN
  SELECT type::text AS type, status::text AS status, customer_id, vendor_id INTO s
    FROM documents WHERE id = NEW.source_document_id AND company_id = NEW.company_id;
  SELECT type::text AS type, status::text AS status, customer_id, vendor_id INTO t
    FROM documents WHERE id = NEW.target_document_id AND company_id = NEW.company_id;
  IF s.type IS NULL OR t.type IS NULL THEN
    RAISE EXCEPTION 'Both documents of an application must exist in this company';
  END IF;
  IF s.type IN ('PAYMENT', 'CREDIT_NOTE') THEN
    IF t.type NOT IN ('INVOICE', 'REFUND') THEN
      RAISE EXCEPTION 'A customer credit can only be applied to an invoice or a refund (got %)', t.type;
    END IF;
    IF s.customer_id IS DISTINCT FROM t.customer_id THEN
      RAISE EXCEPTION 'A credit can only be applied to a document of the same customer';
    END IF;
  ELSIF s.type IN ('BILL_PAYMENT', 'VENDOR_CREDIT') THEN
    IF t.type <> 'BILL' THEN
      RAISE EXCEPTION 'A bill payment or vendor credit can only be applied to a bill (got %)', t.type;
    END IF;
    IF s.vendor_id IS DISTINCT FROM t.vendor_id THEN
      RAISE EXCEPTION 'A bill payment or vendor credit can only be applied to a bill of the same vendor';
    END IF;
  ELSE
    RAISE EXCEPTION 'Only a payment, credit note, bill payment or vendor credit can be applied (got %)', s.type;
  END IF;
  IF s.status <> 'POSTED' OR t.status <> 'POSTED' THEN
    RAISE EXCEPTION 'Only posted documents can be applied to each other';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
