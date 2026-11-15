-- CreateEnum
CREATE TYPE "BankImportSource" AS ENUM ('CSV', 'OFX');

-- CreateEnum
CREATE TYPE "BankTxnStatus" AS ENUM ('PENDING', 'MATCHED', 'ADDED', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('IN_PROGRESS', 'FINISHED');

-- CreateEnum
CREATE TYPE "RuleDirection" AS ENUM ('MONEY_IN', 'MONEY_OUT', 'ANY');

-- CreateEnum
CREATE TYPE "BankRuleAction" AS ENUM ('EXPENSE', 'DEPOSIT', 'TRANSFER');

-- CreateEnum
CREATE TYPE "RuleField" AS ENUM ('DESCRIPTION', 'REFERENCE', 'AMOUNT');

-- CreateEnum
CREATE TYPE "RuleOp" AS ENUM ('CONTAINS', 'NOT_CONTAINS', 'EQUALS', 'STARTS_WITH', 'ENDS_WITH', 'GT', 'LT', 'BETWEEN');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentType" ADD VALUE 'BANK_DEPOSIT';
ALTER TYPE "DocumentType" ADD VALUE 'TRANSFER';

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "from_account_id" UUID;

-- CreateTable
CREATE TABLE "deposit_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "deposit_id" UUID NOT NULL,
    "source_document_id" UUID NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,

    CONSTRAINT "deposit_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_import_batches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "source" "BankImportSource" NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_sha256" TEXT NOT NULL,
    "mapping" JSONB,
    "rows_in_file" INTEGER NOT NULL,
    "rows_imported" INTEGER NOT NULL,
    "rows_duplicate" INTEGER NOT NULL,
    "period_from" DATE,
    "period_to" DATE,
    "statement_balance" DECIMAL(19,4),
    "imported_by" UUID NOT NULL,
    "imported_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_import_mappings" (
    "company_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "mapping" JSONB NOT NULL,

    CONSTRAINT "bank_import_mappings_pkey" PRIMARY KEY ("company_id","account_id")
);

-- CreateTable
CREATE TABLE "bank_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "txn_date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "amount" DECIMAL(19,4) NOT NULL,
    "running_balance" DECIMAL(19,4),
    "external_id" TEXT NOT NULL,
    "status" "BankTxnStatus" NOT NULL DEFAULT 'PENDING',
    "matched_document_id" UUID,
    "suggested_rule_id" UUID,
    "applied_rule_id" UUID,
    "excluded_reason" TEXT,
    "resolved_by" UUID,
    "resolved_at" TIMESTAMPTZ,

    CONSTRAINT "bank_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_rules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "direction" "RuleDirection" NOT NULL,
    "account_id" UUID,
    "match_all" BOOLEAN NOT NULL DEFAULT true,
    "action" "BankRuleAction" NOT NULL,
    "auto_add" BOOLEAN NOT NULL DEFAULT false,
    "vendor_id" UUID,
    "customer_id" UUID,
    "transfer_account_id" UUID,
    "memo" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_rule_conditions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "field" "RuleField" NOT NULL,
    "op" "RuleOp" NOT NULL,
    "value" TEXT NOT NULL,
    "value2" TEXT,

    CONSTRAINT "bank_rule_conditions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_rule_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "percent" DECIMAL(7,4) NOT NULL,
    "description" TEXT,

    CONSTRAINT "bank_rule_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "statement_date" DATE NOT NULL,
    "statement_ending_balance" DECIMAL(19,4) NOT NULL,
    "beginning_balance" DECIMAL(19,4) NOT NULL,
    "status" "ReconciliationStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "started_by" UUID NOT NULL,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_by" UUID,
    "finished_at" TIMESTAMPTZ,
    "undone_note" TEXT,

    CONSTRAINT "reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "reconciliation_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "item_date" DATE NOT NULL,

    CONSTRAINT "reconciliation_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "deposit_items_company_id_deposit_id_idx" ON "deposit_items"("company_id", "deposit_id");

-- CreateIndex
CREATE UNIQUE INDEX "deposit_items_company_id_source_document_id_key" ON "deposit_items"("company_id", "source_document_id");

-- CreateIndex
CREATE INDEX "bank_import_batches_company_id_account_id_imported_at_idx" ON "bank_import_batches"("company_id", "account_id", "imported_at");

-- CreateIndex
CREATE UNIQUE INDEX "bank_import_batches_company_id_id_key" ON "bank_import_batches"("company_id", "id");

-- CreateIndex
CREATE INDEX "bank_transactions_company_id_account_id_status_txn_date_idx" ON "bank_transactions"("company_id", "account_id", "status", "txn_date");

-- CreateIndex
CREATE UNIQUE INDEX "bank_transactions_company_id_id_key" ON "bank_transactions"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_transactions_company_id_account_id_external_id_key" ON "bank_transactions"("company_id", "account_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_transactions_company_id_account_id_matched_document_id_key" ON "bank_transactions"("company_id", "account_id", "matched_document_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_rules_company_id_id_key" ON "bank_rules"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_rules_company_id_name_key" ON "bank_rules"("company_id", "name");

-- CreateIndex
CREATE INDEX "bank_rule_conditions_company_id_rule_id_idx" ON "bank_rule_conditions"("company_id", "rule_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_rule_lines_rule_id_line_no_key" ON "bank_rule_lines"("rule_id", "line_no");

-- CreateIndex
CREATE INDEX "reconciliations_company_id_account_id_statement_date_idx" ON "reconciliations"("company_id", "account_id", "statement_date");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliations_company_id_id_key" ON "reconciliations"("company_id", "id");

-- CreateIndex
CREATE INDEX "reconciliation_items_company_id_reconciliation_id_idx" ON "reconciliation_items"("company_id", "reconciliation_id");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_items_company_id_account_id_document_id_key" ON "reconciliation_items"("company_id", "account_id", "document_id");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_from_account_id_fkey" FOREIGN KEY ("company_id", "from_account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "deposit_items" ADD CONSTRAINT "deposit_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposit_items" ADD CONSTRAINT "deposit_items_company_id_deposit_id_fkey" FOREIGN KEY ("company_id", "deposit_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "deposit_items" ADD CONSTRAINT "deposit_items_company_id_source_document_id_fkey" FOREIGN KEY ("company_id", "source_document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_import_batches" ADD CONSTRAINT "bank_import_batches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_import_batches" ADD CONSTRAINT "bank_import_batches_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_import_mappings" ADD CONSTRAINT "bank_import_mappings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_import_mappings" ADD CONSTRAINT "bank_import_mappings_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_id_batch_id_fkey" FOREIGN KEY ("company_id", "batch_id") REFERENCES "bank_import_batches"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_id_matched_document_id_fkey" FOREIGN KEY ("company_id", "matched_document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_id_suggested_rule_id_fkey" FOREIGN KEY ("company_id", "suggested_rule_id") REFERENCES "bank_rules"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_company_id_applied_rule_id_fkey" FOREIGN KEY ("company_id", "applied_rule_id") REFERENCES "bank_rules"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_company_id_transfer_account_id_fkey" FOREIGN KEY ("company_id", "transfer_account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_company_id_vendor_id_fkey" FOREIGN KEY ("company_id", "vendor_id") REFERENCES "vendors"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_rules" ADD CONSTRAINT "bank_rules_company_id_customer_id_fkey" FOREIGN KEY ("company_id", "customer_id") REFERENCES "customers"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_rule_conditions" ADD CONSTRAINT "bank_rule_conditions_company_id_rule_id_fkey" FOREIGN KEY ("company_id", "rule_id") REFERENCES "bank_rules"("company_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_rule_lines" ADD CONSTRAINT "bank_rule_lines_company_id_rule_id_fkey" FOREIGN KEY ("company_id", "rule_id") REFERENCES "bank_rules"("company_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bank_rule_lines" ADD CONSTRAINT "bank_rule_lines_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_company_id_reconciliation_id_fkey" FOREIGN KEY ("company_id", "reconciliation_id") REFERENCES "reconciliations"("company_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_company_id_document_id_fkey" FOREIGN KEY ("company_id", "document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ════════════════════════════════════════════════════════════════════════
-- Hand-written rules for banking (Phase 5)
-- ════════════════════════════════════════════════════════════════════════

ALTER TABLE "bank_transactions"
  ADD CONSTRAINT "bank_transactions_amount_check" CHECK ("amount" <> 0);
ALTER TABLE "bank_rule_lines"
  ADD CONSTRAINT "bank_rule_lines_percent_check" CHECK ("percent" > 0 AND "percent" <= 100);
ALTER TABLE "deposit_items"
  ADD CONSTRAINT "deposit_items_amount_check" CHECK ("amount" > 0);
ALTER TABLE "documents"
  ADD CONSTRAINT "documents_transfer_accounts_check"
  CHECK ("from_account_id" IS NULL OR "from_account_id" <> "deposit_account_id");

-- One reconciliation in progress per account.
CREATE UNIQUE INDEX "reconciliations_one_in_progress_idx"
  ON "reconciliations" ("company_id", "account_id") WHERE "status" = 'IN_PROGRESS';

-- ── A deposit item moves a posted payment / sales receipt out of Undeposited Funds ──
CREATE FUNCTION deposit_items_validate() RETURNS trigger AS $$
DECLARE
  s record;
  d record;
BEGIN
  SELECT doc.type::text AS type, doc.status::text AS status, a.system_role AS acct_role
    INTO s
    FROM documents doc LEFT JOIN accounts a ON a.id = doc.deposit_account_id AND a.company_id = doc.company_id
   WHERE doc.id = NEW.source_document_id AND doc.company_id = NEW.company_id;
  SELECT type::text AS type, status::text AS status INTO d
    FROM documents WHERE id = NEW.deposit_id AND company_id = NEW.company_id;
  IF s.type IS NULL OR d.type IS NULL THEN
    RAISE EXCEPTION 'Both documents of a deposit item must exist in this company';
  END IF;
  IF d.type <> 'BANK_DEPOSIT' THEN
    RAISE EXCEPTION 'A deposit item must belong to a bank deposit (got %)', d.type;
  END IF;
  IF s.type NOT IN ('PAYMENT', 'SALES_RECEIPT') THEN
    RAISE EXCEPTION 'Only a payment or sales receipt can be deposited (got %)', s.type;
  END IF;
  IF s.acct_role IS DISTINCT FROM 'UNDEPOSITED_FUNDS' THEN
    RAISE EXCEPTION 'Only money held in Undeposited Funds can be deposited';
  END IF;
  IF s.status <> 'POSTED' OR d.status <> 'POSTED' THEN
    RAISE EXCEPTION 'Only posted documents can be deposited';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER deposit_items_validate_trg
  BEFORE INSERT ON "deposit_items"
  FOR EACH ROW EXECUTE FUNCTION deposit_items_validate();

-- ── Reconciliation items: only into a reconciliation in progress, dated on or before the statement ──
CREATE FUNCTION reconciliation_items_validate() RETURNS trigger AS $$
DECLARE r record;
BEGIN
  SELECT status::text AS status, statement_date, account_id INTO r
    FROM reconciliations WHERE id = NEW.reconciliation_id AND company_id = NEW.company_id;
  IF r.status IS NULL THEN RAISE EXCEPTION 'Reconciliation not found'; END IF;
  IF r.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'A finished reconciliation cannot be changed; undo it first';
  END IF;
  IF r.account_id <> NEW.account_id THEN
    RAISE EXCEPTION 'The item belongs to another account than the reconciliation';
  END IF;
  IF NEW.item_date > r.statement_date THEN
    RAISE EXCEPTION 'An item dated after the statement date cannot be reconciled';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER reconciliation_items_validate_trg
  BEFORE INSERT ON "reconciliation_items"
  FOR EACH ROW EXECUTE FUNCTION reconciliation_items_validate();

-- ── A finished reconciliation must tie to the statement exactly (C3: never plug a difference) ──
CREATE FUNCTION reconciliations_check_finished() RETURNS trigger AS $$
DECLARE
  sign numeric;
  cleared numeric;
BEGIN
  IF NEW.status <> 'FINISHED' THEN RETURN NULL; END IF;
  SELECT CASE WHEN account_type_code = 'CREDIT_CARD' THEN -1 ELSE 1 END INTO sign
    FROM accounts WHERE id = NEW.account_id AND company_id = NEW.company_id;
  SELECT COALESCE(SUM(amount), 0) INTO cleared
    FROM reconciliation_items WHERE reconciliation_id = NEW.id AND company_id = NEW.company_id;
  IF NEW.beginning_balance + sign * cleared <> NEW.statement_ending_balance THEN
    RAISE EXCEPTION 'The reconciliation does not tie to the statement: difference %',
      NEW.statement_ending_balance - (NEW.beginning_balance + sign * cleared);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER reconciliations_finished_trg
  AFTER INSERT OR UPDATE ON "reconciliations"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION reconciliations_check_finished();

-- Items of a finished reconciliation can only disappear together with it (undo deletes the whole reconciliation).
CREATE FUNCTION reconciliation_items_protect() RETURNS trigger AS $$
DECLARE st text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Reconciliation items cannot be changed; remove and add them instead';
  END IF;
  SELECT status::text INTO st FROM reconciliations WHERE id = OLD.reconciliation_id AND company_id = OLD.company_id;
  IF st = 'FINISHED' THEN
    RAISE EXCEPTION 'An item of a finished reconciliation cannot be removed; undo the reconciliation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER reconciliation_items_protect_trg
  BEFORE UPDATE OR DELETE ON "reconciliation_items"
  FOR EACH ROW EXECUTE FUNCTION reconciliation_items_protect();

-- Finishing is one-way; the only way back is deleting the whole reconciliation (undo).
CREATE FUNCTION reconciliations_protect() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'FINISHED' THEN
    RAISE EXCEPTION 'A finished reconciliation cannot be changed; undo it instead';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER reconciliations_protect_trg
  BEFORE UPDATE OR DELETE ON "reconciliations"
  FOR EACH ROW EXECUTE FUNCTION reconciliations_protect();
-- Undo = deleting the whole reconciliation; its items go with it (cascade).

-- ── A reconciled document can no longer be edited or voided (A7): no new entry may reference it ──
CREATE FUNCTION journal_entries_reconciled_lock() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM reconciliation_items ri
     WHERE ri.company_id = NEW.company_id AND ri.document_id = NEW.source_id
  ) THEN
    RAISE EXCEPTION 'This document is part of a reconciliation and cannot be changed. Undo the reconciliation first.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entries_reconciled_lock_trg
  BEFORE INSERT ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION journal_entries_reconciled_lock();

-- ── Tenant isolation (J2) ───────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['deposit_items', 'bank_import_batches', 'bank_import_mappings', 'bank_transactions',
                           'bank_rules', 'bank_rule_conditions', 'bank_rule_lines', 'reconciliations', 'reconciliation_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "bank_import_batches" TO finexerp_app;
GRANT SELECT, INSERT, UPDATE ON "bank_import_mappings", "bank_transactions" TO finexerp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "deposit_items", "bank_rules", "bank_rule_conditions", "bank_rule_lines", "reconciliations", "reconciliation_items" TO finexerp_app;
