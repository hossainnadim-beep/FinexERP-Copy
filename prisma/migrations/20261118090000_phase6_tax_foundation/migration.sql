-- Phase 6 (Tax) step 1: tax settings, tax codes, effective-dated rates. All OPTIONAL: nothing here is read unless a tax feature is on.


-- CreateEnum
CREATE TYPE "TaxComponent" AS ENUM ('VAT', 'SD');

-- CreateEnum
CREATE TYPE "TaxCodeKind" AS ENUM ('STANDARD', 'REDUCED', 'SPECIFIC', 'ZERO_RATED', 'EXEMPT', 'IMPORT');

-- CreateEnum
CREATE TYPE "TaxScope" AS ENUM ('SALES', 'PURCHASES', 'BOTH');

-- CreateEnum
CREATE TYPE "TaxPriceMode" AS ENUM ('EXCLUSIVE', 'INCLUSIVE');

-- CreateEnum
CREATE TYPE "RateBasis" AS ENUM ('PERCENT', 'FIXED_PER_UNIT');

-- CreateTable
CREATE TABLE "tax_settings" (
    "company_id" UUID NOT NULL,
    "tax_reporting_basis" "AccountingMethod" NOT NULL DEFAULT 'ACCRUAL',
    "default_price_mode" "TaxPriceMode" NOT NULL DEFAULT 'EXCLUSIVE',
    "updated_at" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "tax_settings_pkey" PRIMARY KEY ("company_id")
);

-- CreateTable
CREATE TABLE "tax_codes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "TaxCodeKind" NOT NULL,
    "scope" "TaxScope" NOT NULL DEFAULT 'BOTH',
    "is_rebatable_default" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "tax_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_rates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "tax_code_id" UUID NOT NULL,
    "component" "TaxComponent" NOT NULL,
    "basis" "RateBasis" NOT NULL DEFAULT 'PERCENT',
    "rate" DECIMAL(18,8) NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_to" DATE,
    "legal_ref" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "tax_rates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_codes_company_id_id_key" ON "tax_codes"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tax_codes_company_id_code_key" ON "tax_codes"("company_id", "code");

-- CreateIndex
CREATE INDEX "tax_rates_company_id_tax_code_id_component_effective_from_idx" ON "tax_rates"("company_id", "tax_code_id", "component", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "tax_rates_company_id_id_key" ON "tax_rates"("company_id", "id");
-- AddForeignKey
ALTER TABLE "tax_settings" ADD CONSTRAINT "tax_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "tax_codes" ADD CONSTRAINT "tax_codes_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "tax_rates" ADD CONSTRAINT "tax_rates_company_id_tax_code_id_fkey" FOREIGN KEY ("company_id", "tax_code_id") REFERENCES "tax_codes"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ── Integrity rules for rates (database level, J1) ──────────────────────
ALTER TABLE "tax_rates" ADD CONSTRAINT tax_rates_rate_range_chk
  CHECK (rate >= 0 AND (basis <> 'PERCENT' OR rate <= 100));
ALTER TABLE "tax_rates" ADD CONSTRAINT tax_rates_dates_chk
  CHECK (effective_to IS NULL OR effective_to >= effective_from);

-- A zero-rated or exempt code carries no rate; the date ranges of one code and
-- component never overlap, so the rate on any date is unambiguous.
CREATE OR REPLACE FUNCTION tax_rates_validate() RETURNS trigger AS $$
DECLARE
  k "TaxCodeKind";
BEGIN
  SELECT kind INTO k FROM tax_codes WHERE company_id = NEW.company_id AND id = NEW.tax_code_id;
  IF k IN ('ZERO_RATED', 'EXEMPT') THEN
    RAISE EXCEPTION 'A zero-rated or exempt tax code cannot have a rate';
  END IF;
  IF EXISTS (
    SELECT 1 FROM tax_rates r
    WHERE r.company_id = NEW.company_id AND r.tax_code_id = NEW.tax_code_id
      AND r.component = NEW.component AND r.id <> NEW.id
      AND daterange(r.effective_from, r.effective_to, '[]') && daterange(NEW.effective_from, NEW.effective_to, '[]')
  ) THEN
    RAISE EXCEPTION 'Rate dates overlap an existing % rate of this tax code', NEW.component;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tax_rates_validate_trg
  BEFORE INSERT OR UPDATE ON "tax_rates"
  FOR EACH ROW EXECUTE FUNCTION tax_rates_validate();

-- A tax code that has rates cannot become zero-rated or exempt.
CREATE OR REPLACE FUNCTION tax_codes_kind_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.kind IN ('ZERO_RATED', 'EXEMPT') AND NEW.kind IS DISTINCT FROM OLD.kind
     AND EXISTS (SELECT 1 FROM tax_rates WHERE company_id = NEW.company_id AND tax_code_id = NEW.id) THEN
    RAISE EXCEPTION 'Remove the rates of tax code % before making it zero-rated or exempt', NEW.code;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tax_codes_kind_guard_trg
  BEFORE UPDATE ON "tax_codes"
  FOR EACH ROW EXECUTE FUNCTION tax_codes_kind_guard();

-- ── Tenant isolation (J2) ───────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tax_settings', 'tax_codes', 'tax_rates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON "tax_settings", "tax_codes" TO finexerp_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "tax_rates" TO finexerp_app;
