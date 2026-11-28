import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { listInventoryItems } from "@/modules/inventory/service";
import { Decimal } from "@/ledger/money";

export const metadata = { title: "Inventory stock on hand" };

export default async function InventoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ lowStock?: string }>;
}) {
  const { companyId } = await params;
  const isLowStockFilter = (await searchParams).lowStock === "1";
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.view");

  const [company, items] = await Promise.all([
    getCompany(actor),
    listInventoryItems(actor, { lowStockOnly: isLowStockFilter }),
  ]);

  const canManage = can(actor.role, "sales.manage");
  const base = `/c/${companyId}/inventory`;

  // Compute summary metrics
  const totalValue = items.reduce((acc, i) => acc.plus(new Decimal(i.totalValue)), new Decimal(0));
  const lowStockCount = items.filter((i) => i.isLowStock).length;

  return (
    <div className="grid gap-6">
      <PageHeader title="Perpetual Inventory Management (IAS 2)">
        <Link
          href={isLowStockFilter ? base : `${base}?lowStock=1`}
          className={buttonVariants({ variant: isLowStockFilter ? "secondary" : "outline", size: "sm" })}
        >
          {isLowStockFilter ? "Show all items" : `Low stock alerts (${lowStockCount})`}
        </Link>
        <Link
          href={`/c/${companyId}/reports/inventory-valuation`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          Valuation Report
        </Link>
        {canManage ? (
          <>
            <Link href={`${base}/adjustments/new`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Adjust Stock / NRV
            </Link>
            <Link href={`/c/${companyId}/items/new`} className={buttonVariants({ size: "sm" })}>
              New Inventory Item
            </Link>
          </>
        ) : null}
      </PageHeader>

      {/* Summary KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            Total Inventory Carrying Value
          </div>
          <div className="mt-2 text-2xl font-bold tracking-tight text-emerald-700 dark:text-emerald-400">
            {formatAmount(totalValue.toFixed(2), company.numberFormat, 2)} {company.homeCurrency}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Perpetual lower of cost and net realisable value</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Tracked Inventory SKUs</div>
          <div className="mt-2 text-2xl font-bold tracking-tight">{items.length} items</div>
          <p className="mt-1 text-xs text-muted-foreground">Weighted average &amp; FIFO cost formulas</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm">
          <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Reorder Level Alerts</div>
          <div className="mt-2 text-2xl font-bold tracking-tight">
            {lowStockCount > 0 ? (
              <span className="text-amber-600 dark:text-amber-400">{lowStockCount} below reorder point</span>
            ) : (
              <span className="text-emerald-600 dark:text-emerald-400">All stocks optimal</span>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Automated perpetual threshold monitoring</p>
        </div>
      </div>

      {/* Stock Table */}
      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          No inventory items found. Create an item with type &ldquo;Inventory&rdquo; to start perpetual tracking.
        </div>
      ) : (
        <div className="rounded-lg border bg-card shadow-sm">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item / Product</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead>Costing Formula</TableHead>
                <TableHead className="text-right">Quantity On Hand</TableHead>
                <TableHead className="text-right">Average Unit Cost</TableHead>
                <TableHead className="text-right">Total Carrying Value</TableHead>
                <TableHead className="text-right">Reorder Point</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.id} className={i.isActive ? "" : "text-muted-foreground opacity-75"}>
                  <TableCell>
                    <Link href={`${base}/${i.id}`} className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
                      {i.name}
                    </Link>
                    {!i.isActive ? <Badge variant="outline" className="ml-2">Inactive</Badge> : null}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{i.sku || "—"}</TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="font-mono text-xs">
                      {i.costingMethod === "FIFO" ? "FIFO" : "Weighted Avg"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {i.quantityOnHand} {i.unit || "units"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(i.averageCost, company.numberFormat, 2)}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {formatAmount(i.totalValue, company.numberFormat, 2)}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground tabular-nums">
                    {i.reorderPoint ? `${i.reorderPoint} ${i.unit || ""}` : "—"}
                  </TableCell>
                  <TableCell>
                    {i.isLowStock ? (
                      <Badge variant="destructive" className="bg-amber-600 hover:bg-amber-700">Low Stock</Badge>
                    ) : (
                      <Badge variant="outline" className="text-emerald-700 border-emerald-300 dark:text-emerald-400">In Stock</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Link href={`${base}/${i.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                        Stock Card
                      </Link>
                      {canManage ? (
                        <Link href={`${base}/adjustments/new?itemId=${i.id}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                          Adjust
                        </Link>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
