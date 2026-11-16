-- Phase 7 step 4: Statement of Cash Flows role per detail type (CLAUDE.md G5, J3).
-- Configuration data only: no posting table changes.

CREATE TYPE "CashflowTag" AS ENUM (
  'NONE', 'INTEREST_PAID', 'INTEREST_RECEIVED', 'DIVIDENDS_RECEIVED', 'DIVIDENDS_PAID', 'INCOME_TAX', 'DEPRECIATION_AMORTISATION'
);

ALTER TABLE "detail_types" ADD COLUMN "cashflow_tag" "CashflowTag" NOT NULL DEFAULT 'NONE';

-- Existing reference rows (the seed keeps these in step from now on).
UPDATE "detail_types" SET "cashflow_tag" = 'INTEREST_PAID' WHERE "code" = 'INTEREST_EXPENSE';
UPDATE "detail_types" SET "cashflow_tag" = 'INTEREST_RECEIVED' WHERE "code" = 'INTEREST_INCOME';
UPDATE "detail_types" SET "cashflow_tag" = 'DIVIDENDS_RECEIVED' WHERE "code" = 'DIVIDEND_INCOME';
UPDATE "detail_types" SET "cashflow_tag" = 'DIVIDENDS_PAID' WHERE "code" IN ('OWNERS_DRAWINGS', 'DIVIDENDS_DECLARED', 'DIVIDENDS_PAYABLE');
UPDATE "detail_types" SET "cashflow_tag" = 'INCOME_TAX'
 WHERE "code" IN ('INCOME_TAX_EXPENSE', 'DEFERRED_TAX_EXPENSE', 'CURRENT_TAX_PAYABLE', 'ADVANCE_INCOME_TAX', 'DEFERRED_TAX_ASSET', 'DEFERRED_TAX_LIABILITY');
UPDATE "detail_types" SET "cashflow_tag" = 'DEPRECIATION_AMORTISATION' WHERE "code" IN ('ACCUMULATED_DEPRECIATION', 'ACCUMULATED_AMORTISATION');
