-- Phase 7 step 3: presentation roles on the statement line items (CLAUDE.md D2, G, J3).
-- Configuration data only: no posting table changes.

CREATE TYPE "PlGroup" AS ENUM (
  'REVENUE', 'COST_OF_SALES', 'OTHER_INCOME', 'DISTRIBUTION_COSTS', 'ADMINISTRATIVE_EXPENSES', 'OTHER_EXPENSES',
  'FINANCE_INCOME', 'FINANCE_COSTS', 'SHARE_OF_ASSOCIATES', 'INCOME_TAX_EXPENSE', 'DISCONTINUED_OPERATIONS'
);
CREATE TYPE "EquityComponent" AS ENUM ('SHARE_CAPITAL', 'RETAINED_EARNINGS', 'OTHER_RESERVES');

ALTER TABLE "statement_line_items"
  ADD COLUMN "pl_group" "PlGroup",
  ADD COLUMN "oci_reclassifiable" BOOLEAN,
  ADD COLUMN "equity_component" "EquityComponent",
  ADD COLUMN "closes_to_line_item_code" TEXT;

-- Existing reference rows (the seed keeps these in step from now on).
UPDATE "statement_line_items" SET "pl_group" = "code"::"PlGroup"
 WHERE "statement" = 'PL' AND "code" IN (
  'REVENUE', 'COST_OF_SALES', 'OTHER_INCOME', 'DISTRIBUTION_COSTS', 'ADMINISTRATIVE_EXPENSES', 'OTHER_EXPENSES',
  'FINANCE_INCOME', 'FINANCE_COSTS', 'SHARE_OF_ASSOCIATES', 'INCOME_TAX_EXPENSE', 'DISCONTINUED_OPERATIONS');
UPDATE "statement_line_items" SET "equity_component" = "code"::"EquityComponent"
 WHERE "code" IN ('SHARE_CAPITAL', 'RETAINED_EARNINGS', 'OTHER_RESERVES');
UPDATE "statement_line_items" SET "oci_reclassifiable" = FALSE, "closes_to_line_item_code" = 'OTHER_RESERVES' WHERE "code" = 'OCI_NOT_RECLASSIFIABLE';
UPDATE "statement_line_items" SET "oci_reclassifiable" = TRUE,  "closes_to_line_item_code" = 'OTHER_RESERVES' WHERE "code" = 'OCI_RECLASSIFIABLE';
