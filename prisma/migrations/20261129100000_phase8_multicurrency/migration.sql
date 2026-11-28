-- Phase 8B: Multi-Currency Accounting (IAS 21)

-- AlterTable
ALTER TABLE "customers" ADD COLUMN "currency" CHAR(3);
ALTER TABLE "vendors" ADD COLUMN "currency" CHAR(3);

-- CreateTable
CREATE TABLE "exchange_rates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "from_currency" CHAR(3) NOT NULL,
    "to_currency" CHAR(3) NOT NULL,
    "rate_date" DATE NOT NULL,
    "rate" DECIMAL(18,8) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rates_company_id_id_key" ON "exchange_rates"("company_id", "id");
CREATE UNIQUE INDEX "exchange_rates_company_id_from_currency_to_currency_rate_date_key" ON "exchange_rates"("company_id", "from_currency", "to_currency", "rate_date");
CREATE INDEX "exchange_rates_company_id_from_currency_to_currency_rate_date_idx" ON "exchange_rates"("company_id", "from_currency", "to_currency", "rate_date");

-- AddForeignKey
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Integrity constraints
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_rate_chk" CHECK (rate > 0);

-- Tenant isolation (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['exchange_rates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON "exchange_rates" TO finexerp_app;
