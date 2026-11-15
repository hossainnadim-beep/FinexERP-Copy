-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('JOURNAL');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('POSTED', 'VOID');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "closing_date" DATE,
ADD COLUMN     "closing_password_hash" TEXT;

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendors" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sequences" (
    "company_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "last_no" INTEGER NOT NULL,

    CONSTRAINT "sequences_pkey" PRIMARY KEY ("company_id","key")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "type" "DocumentType" NOT NULL,
    "doc_no" TEXT NOT NULL,
    "doc_date" DATE NOT NULL,
    "status" "DocumentStatus" NOT NULL DEFAULT 'POSTED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "currency" CHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,8) NOT NULL DEFAULT 1,
    "memo" TEXT,
    "current_journal_entry_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "voided_at" TIMESTAMPTZ,
    "voided_by" UUID,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "entry_no" INTEGER NOT NULL,
    "entry_date" DATE NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "source_type" "DocumentType" NOT NULL,
    "source_id" UUID NOT NULL,
    "source_version" INTEGER NOT NULL,
    "memo" TEXT,
    "is_reversal" BOOLEAN NOT NULL DEFAULT false,
    "reverses_entry_id" UUID,
    "closing_override_id" UUID,
    "posted_by" UUID NOT NULL,
    "posted_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "journal_entry_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "account_id" UUID NOT NULL,
    "debit" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "credit" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,8) NOT NULL,
    "home_debit" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "home_credit" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "entry_date" DATE NOT NULL,
    "customer_id" UUID,
    "vendor_id" UUID,
    "description" TEXT,

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "closing_overrides" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,
    "closing_date" DATE NOT NULL,
    "entry_date" DATE NOT NULL,

    CONSTRAINT "closing_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customers_company_id_name_idx" ON "customers"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "customers_company_id_id_key" ON "customers"("company_id", "id");

-- CreateIndex
CREATE INDEX "vendors_company_id_name_idx" ON "vendors"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "vendors_company_id_id_key" ON "vendors"("company_id", "id");

-- CreateIndex
CREATE INDEX "documents_company_id_type_doc_date_idx" ON "documents"("company_id", "type", "doc_date");

-- CreateIndex
CREATE UNIQUE INDEX "documents_company_id_id_key" ON "documents"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_company_id_type_doc_no_key" ON "documents"("company_id", "type", "doc_no");

-- CreateIndex
CREATE UNIQUE INDEX "documents_company_id_current_journal_entry_id_key" ON "documents"("company_id", "current_journal_entry_id");

-- CreateIndex
CREATE INDEX "journal_entries_company_id_entry_date_idx" ON "journal_entries"("company_id", "entry_date");

-- CreateIndex
CREATE INDEX "journal_entries_company_id_source_id_idx" ON "journal_entries"("company_id", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_company_id_id_key" ON "journal_entries"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_company_id_entry_no_key" ON "journal_entries"("company_id", "entry_no");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_company_id_reverses_entry_id_key" ON "journal_entries"("company_id", "reverses_entry_id");

-- CreateIndex
CREATE INDEX "journal_lines_company_id_account_id_entry_date_idx" ON "journal_lines"("company_id", "account_id", "entry_date");

-- CreateIndex
CREATE INDEX "journal_lines_company_id_entry_date_idx" ON "journal_lines"("company_id", "entry_date");

-- CreateIndex
CREATE INDEX "journal_lines_company_id_customer_id_idx" ON "journal_lines"("company_id", "customer_id");

-- CreateIndex
CREATE INDEX "journal_lines_company_id_vendor_id_idx" ON "journal_lines"("company_id", "vendor_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_lines_journal_entry_id_line_no_key" ON "journal_lines"("journal_entry_id", "line_no");

-- CreateIndex
CREATE INDEX "closing_overrides_company_id_at_idx" ON "closing_overrides"("company_id", "at");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sequences" ADD CONSTRAINT "sequences_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_company_id_current_journal_entry_id_fkey" FOREIGN KEY ("company_id", "current_journal_entry_id") REFERENCES "journal_entries"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_source_id_fkey" FOREIGN KEY ("company_id", "source_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_reverses_entry_id_fkey" FOREIGN KEY ("company_id", "reverses_entry_id") REFERENCES "journal_entries"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_closing_override_id_fkey" FOREIGN KEY ("closing_override_id") REFERENCES "closing_overrides"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_journal_entry_id_fkey" FOREIGN KEY ("company_id", "journal_entry_id") REFERENCES "journal_entries"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_account_id_fkey" FOREIGN KEY ("company_id", "account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_customer_id_fkey" FOREIGN KEY ("company_id", "customer_id") REFERENCES "customers"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_company_id_vendor_id_fkey" FOREIGN KEY ("company_id", "vendor_id") REFERENCES "vendors"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "closing_overrides" ADD CONSTRAINT "closing_overrides_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ════════════════════════════════════════════════════════════════════════
-- Hand-written ledger rules (CLAUDE.md sections A, E, I)
-- These hold for EVERY writer, including the database owner. The service
-- layer (postTransaction) checks the same rules first to give clear messages.
-- ════════════════════════════════════════════════════════════════════════

-- ── A5: debit OR credit, never both, never negative ─────────────────────
ALTER TABLE "journal_lines"
  ADD CONSTRAINT "journal_lines_amounts_not_negative_check"
    CHECK ("debit" >= 0 AND "credit" >= 0 AND "home_debit" >= 0 AND "home_credit" >= 0),
  ADD CONSTRAINT "journal_lines_debit_or_credit_check"
    CHECK (NOT ("debit" > 0 AND "credit" > 0) AND NOT ("home_debit" > 0 AND "home_credit" > 0)),
  -- the home-currency amount sits on the same side as the transaction amount
  ADD CONSTRAINT "journal_lines_same_side_check"
    CHECK (NOT ("debit" > 0 AND "home_credit" > 0) AND NOT ("credit" > 0 AND "home_debit" > 0)),
  ADD CONSTRAINT "journal_lines_not_empty_check"
    CHECK ("debit" + "credit" + "home_debit" + "home_credit" > 0),
  ADD CONSTRAINT "journal_lines_rate_positive_check" CHECK ("exchange_rate" > 0),
  ADD CONSTRAINT "journal_lines_one_party_check" CHECK ("customer_id" IS NULL OR "vendor_id" IS NULL);

ALTER TABLE "journal_entries"
  ADD CONSTRAINT "journal_entries_reversal_check"
    CHECK ("is_reversal" = ("reverses_entry_id" IS NOT NULL)),
  ADD CONSTRAINT "journal_entries_not_self_reversal_check"
    CHECK ("reverses_entry_id" IS NULL OR "reverses_entry_id" <> "id");

ALTER TABLE "documents"
  ADD CONSTRAINT "documents_rate_positive_check" CHECK ("exchange_rate" > 0),
  ADD CONSTRAINT "documents_version_check" CHECK ("version" >= 1);

-- ── A2/A3: every entry balances, in transaction AND home currency ───────
-- Deferred to COMMIT, so it sees the complete entry. Fires for the entry row
-- (catches an entry with no lines) and for every line.
CREATE FUNCTION journal_entry_check_balanced() RETURNS trigger AS $$
DECLARE
  v_entry uuid;
  v_n int; v_d numeric; v_c numeric; v_hd numeric; v_hc numeric;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN v_entry := NEW.id; ELSE v_entry := NEW.journal_entry_id; END IF;
  SELECT count(*), coalesce(sum(debit), 0), coalesce(sum(credit), 0),
         coalesce(sum(home_debit), 0), coalesce(sum(home_credit), 0)
    INTO v_n, v_d, v_c, v_hd, v_hc
    FROM journal_lines WHERE journal_entry_id = v_entry;
  IF v_n < 2 THEN
    RAISE EXCEPTION 'Journal entry % must have at least two lines (it has %)', v_entry, v_n;
  END IF;
  IF v_d <> v_c THEN
    RAISE EXCEPTION 'Journal entry % is not balanced in transaction currency: debits % <> credits %', v_entry, v_d, v_c;
  END IF;
  IF v_hd <> v_hc THEN
    RAISE EXCEPTION 'Journal entry % is not balanced in home currency: debits % <> credits %', v_entry, v_hd, v_hc;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER journal_entries_balanced_trg
  AFTER INSERT ON "journal_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_entry_check_balanced();

CREATE CONSTRAINT TRIGGER journal_lines_balanced_trg
  AFTER INSERT ON "journal_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION journal_entry_check_balanced();

-- ── A7: posted entries and lines are never changed or deleted ───────────
CREATE FUNCTION ledger_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Posted ledger rows are immutable: % on % is not allowed. Post a reversing entry instead.', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entries_immutable_trg
  BEFORE UPDATE OR DELETE ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION ledger_immutable();

CREATE TRIGGER journal_lines_immutable_trg
  BEFORE UPDATE OR DELETE ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION ledger_immutable();

CREATE TRIGGER closing_overrides_immutable_trg
  BEFORE UPDATE OR DELETE ON "closing_overrides"
  FOR EACH ROW EXECUTE FUNCTION ledger_immutable();

-- ── I2: closing date lock; entry header rules ───────────────────────────
CREATE FUNCTION journal_entries_validate() RETURNS trigger AS $$
DECLARE
  v_closing date;
  v_orig record;
BEGIN
  -- posted_at is always the transaction time; lines may only join in this transaction.
  NEW.posted_at := now();

  SELECT closing_date INTO v_closing FROM companies WHERE id = NEW.company_id;
  IF v_closing IS NOT NULL AND NEW.entry_date <= v_closing THEN
    IF NEW.closing_override_id IS NULL THEN
      RAISE EXCEPTION 'The books are closed up to %: an entry dated % needs a logged closing-date override', v_closing, NEW.entry_date;
    END IF;
    PERFORM 1 FROM closing_overrides o
      WHERE o.id = NEW.closing_override_id AND o.company_id = NEW.company_id AND o.entry_date = NEW.entry_date;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The closing-date override does not match this company and entry date';
    END IF;
  END IF;

  IF NEW.reverses_entry_id IS NOT NULL THEN
    SELECT source_type, source_id, is_reversal INTO v_orig
      FROM journal_entries WHERE id = NEW.reverses_entry_id AND company_id = NEW.company_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The entry being reversed does not exist in this company';
    END IF;
    IF v_orig.is_reversal THEN
      RAISE EXCEPTION 'A reversing entry cannot itself be reversed';
    END IF;
    IF v_orig.source_type <> NEW.source_type OR v_orig.source_id <> NEW.source_id THEN
      RAISE EXCEPTION 'A reversing entry must belong to the same source document as the entry it reverses';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entries_validate_trg
  BEFORE INSERT ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION journal_entries_validate();

-- ── E1 and line rules ───────────────────────────────────────────────────
CREATE FUNCTION journal_lines_validate() RETURNS trigger AS $$
DECLARE
  v_entry record;
  v_type text;
BEGIN
  SELECT entry_date, currency, posted_at INTO v_entry
    FROM journal_entries WHERE id = NEW.journal_entry_id AND company_id = NEW.company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Journal entry % does not exist in this company', NEW.journal_entry_id;
  END IF;
  -- A committed entry can never gain lines: lines join only in the entry's own transaction.
  IF v_entry.posted_at <> now() THEN
    RAISE EXCEPTION 'Lines cannot be added to an entry that is already posted';
  END IF;
  IF NEW.currency <> v_entry.currency THEN
    RAISE EXCEPTION 'Line currency % differs from the entry currency %', NEW.currency, v_entry.currency;
  END IF;
  NEW.entry_date := v_entry.entry_date;

  -- Control accounts: an AR line must name a customer, an AP line a vendor.
  SELECT account_type_code INTO v_type FROM accounts WHERE id = NEW.account_id AND company_id = NEW.company_id;
  IF v_type = 'ACCOUNTS_RECEIVABLE' AND NEW.customer_id IS NULL THEN
    RAISE EXCEPTION 'A line to Accounts Receivable must name a customer';
  END IF;
  IF v_type = 'ACCOUNTS_PAYABLE' AND NEW.vendor_id IS NULL THEN
    RAISE EXCEPTION 'A line to Accounts Payable must name a vendor';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_lines_validate_trg
  BEFORE INSERT ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION journal_lines_validate();

-- ── Tenant isolation (J2) ───────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['documents', 'journal_entries', 'journal_lines', 'closing_overrides',
                           'customers', 'vendors', 'sequences'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id())', t);
  END LOOP;
END $$;

-- ── Privileges: the app can INSERT ledger rows but never UPDATE or DELETE them ──
GRANT SELECT, INSERT ON "journal_entries", "journal_lines", "closing_overrides" TO finexerp_app;
GRANT SELECT, INSERT, UPDATE ON "documents", "customers", "vendors", "sequences" TO finexerp_app;
