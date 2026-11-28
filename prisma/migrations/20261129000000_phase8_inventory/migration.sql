-- Phase 8A: Perpetual Inventory Management (IAS 2)

-- AlterEnum
ALTER TYPE "DocumentType" ADD VALUE IF NOT EXISTS 'INVENTORY_ADJUSTMENT';

-- AlterEnum
ALTER TYPE "ItemType" ADD VALUE IF NOT EXISTS 'INVENTORY';

-- CreateEnum
CREATE TYPE "InventoryCostingMethod" AS ENUM ('WEIGHTED_AVERAGE', 'FIFO');

-- CreateEnum
CREATE TYPE "InventoryMovementType" AS ENUM (
    'PURCHASE_RECEIPT',
    'SALES_DISPATCH',
    'CUSTOMER_RETURN',
    'VENDOR_RETURN',
    'STOCK_ADJUSTMENT',
    'NRV_WRITE_DOWN'
);

-- AlterTable items
ALTER TABLE "items" ADD COLUMN "costing_method" "InventoryCostingMethod" NOT NULL DEFAULT 'WEIGHTED_AVERAGE';
ALTER TABLE "items" ADD COLUMN "purchase_cost" DECIMAL(19,4);
ALTER TABLE "items" ADD COLUMN "asset_account_id" UUID;
ALTER TABLE "items" ADD COLUMN "cogs_account_id" UUID;
ALTER TABLE "items" ADD COLUMN "reorder_point" DECIMAL(19,4);
ALTER TABLE "items" ADD COLUMN "unit" TEXT;
ALTER TABLE "items" ADD COLUMN "track_inventory" BOOLEAN NOT NULL DEFAULT false;

-- AddForeignKeys to items
ALTER TABLE "items" ADD CONSTRAINT "items_company_id_asset_account_id_fkey" FOREIGN KEY ("company_id", "asset_account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "items" ADD CONSTRAINT "items_company_id_cogs_account_id_fkey" FOREIGN KEY ("company_id", "cogs_account_id") REFERENCES "accounts"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- CreateTable inventory_movements
CREATE TABLE "inventory_movements" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "document_line_id" UUID,
    "movement_date" DATE NOT NULL,
    "movement_type" "InventoryMovementType" NOT NULL,
    "quantity" DECIMAL(19,4) NOT NULL,
    "unit_cost" DECIMAL(19,4) NOT NULL,
    "total_cost" DECIMAL(19,4) NOT NULL,
    "quantity_on_hand_after" DECIMAL(19,4) NOT NULL,
    "average_cost_after" DECIMAL(19,4) NOT NULL,
    "total_value_after" DECIMAL(19,4) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable inventory_layers
CREATE TABLE "inventory_layers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "layer_date" DATE NOT NULL,
    "original_quantity" DECIMAL(19,4) NOT NULL,
    "remaining_quantity" DECIMAL(19,4) NOT NULL,
    "unit_cost" DECIMAL(19,4) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_layers_pkey" PRIMARY KEY ("id")
);

-- Indexes for inventory_movements
CREATE UNIQUE INDEX "inventory_movements_company_id_id_key" ON "inventory_movements"("company_id", "id");
CREATE INDEX "inventory_movements_company_id_item_id_movement_date_idx" ON "inventory_movements"("company_id", "item_id", "movement_date");
CREATE INDEX "inventory_movements_company_id_document_id_idx" ON "inventory_movements"("company_id", "document_id");

-- Indexes for inventory_layers
CREATE UNIQUE INDEX "inventory_layers_company_id_id_key" ON "inventory_layers"("company_id", "id");
CREATE INDEX "inventory_layers_company_id_item_id_layer_date_idx" ON "inventory_layers"("company_id", "item_id", "layer_date");
CREATE INDEX "inventory_layers_company_id_item_id_remaining_quantity_idx" ON "inventory_layers"("company_id", "item_id", "remaining_quantity");

-- Foreign Keys for inventory_movements
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_company_id_item_id_fkey" FOREIGN KEY ("company_id", "item_id") REFERENCES "items"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_company_id_document_id_fkey" FOREIGN KEY ("company_id", "document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Foreign Keys for inventory_layers
ALTER TABLE "inventory_layers" ADD CONSTRAINT "inventory_layers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_layers" ADD CONSTRAINT "inventory_layers_company_id_item_id_fkey" FOREIGN KEY ("company_id", "item_id") REFERENCES "items"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "inventory_layers" ADD CONSTRAINT "inventory_layers_company_id_document_id_fkey" FOREIGN KEY ("company_id", "document_id") REFERENCES "documents"("company_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Integrity constraints
ALTER TABLE "inventory_layers" ADD CONSTRAINT "inventory_layers_quantities_chk" CHECK (
    original_quantity > 0 AND remaining_quantity >= 0 AND remaining_quantity <= original_quantity
);
ALTER TABLE "inventory_layers" ADD CONSTRAINT "inventory_layers_cost_chk" CHECK (unit_cost >= 0);
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_non_zero_qty_or_val" CHECK (
    (movement_type = 'NRV_WRITE_DOWN' AND quantity = 0) OR (movement_type <> 'NRV_WRITE_DOWN' AND quantity <> 0)
);

-- Tenant isolation (RLS)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory_movements', 'inventory_layers'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (company_id = app_current_company_id()) WITH CHECK (company_id = app_current_company_id())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON "inventory_movements", "inventory_layers" TO finexerp_app;
