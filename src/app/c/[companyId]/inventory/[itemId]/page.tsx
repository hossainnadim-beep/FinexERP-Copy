import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { getItemStockCard } from "@/modules/inventory/service";

export const metadata = { title: "Stock card ledger" };

function formatMovementType(type: string): string {
  switch (type) {
    case "PURCHASE_RECEIPT": return "Purchase Receipt (Bill)";
    case "SALES_DISPATCH": return "Sales Dispatch (Invoice/Receipt)";
    case "CUSTOMER_RETURN": return "Customer Return (Credit Note)";
    case "VENDOR_RETURN": return "Vendor Return (Vendor Credit)";
    case "STOCK_ADJUSTMENT": return "Stock Count Adjustment";
    case "NRV_WRITE_DOWN": return "IAS 2 NRV Write-Down";
    default: return type;
  }
}

export default async function ItemStockCardPage({
  params,
}: {
  params: Promise<{ companyId: string; itemId: string }>;
}) {
  const { companyId, itemId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.view");

  const [company, stockData] = await Promise.all([
    getCompany(actor),
    getItemStockCard(actor, itemId).catch(() => notFound()),
  ]);

  const { item, movements } = stockData;
  const canManage = can(actor.role, "sales.manage");

  return (
    <div className="grid gap-6">
      <PageHeader title={`Stock Card: ${item.name}`}>
        <Link href={`/c/${companyId}/inventory`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          &larr; Back to Stock on Hand
        </Link>
        {canManage ? (
          <>
            <Link href={`/c/${companyId}/inventory/adjustments/new?itemId=${item.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Adjust Stock / NRV
            </Link>
            <Link href={`/c/${companyId}/items/${item.id}`} className={buttonVariants({ size: "sm" })}>
              Edit Item Master
            </Link>
          </>
        ) : null}
      </PageHeader>

      {/* Item Overview Banner */}
      <div className="grid gap-4 rounded-xl border bg-card p-5 shadow-sm sm:grid-cols-4">
        <div>
          <span className="text-xs text-muted-foreground uppercase">SKU / Code</span>
          <div className="font-mono text-sm font-semibold">{item.sku || "—"}</div>
        </div>
        <div>
          <span className="text-xs text-muted-foreground uppercase">Costing Formula</span>
          <div>
            <Badge variant="secondary" className="font-mono text-xs">
              {item.costingMethod === "FIFO" ? "FIFO (First-In, First-Out)" : "Moving Weighted Average"}
            </Badge>
          </div>
        </div>
        <div>
          <span className="text-xs text-muted-foreground uppercase">Current On Hand</span>
          <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400">
            {item.quantityOnHand} {item.unit || "units"}
          </div>
        </div>
        <div>
          <span className="text-xs text-muted-foreground uppercase">Total Carrying Value</span>
          <div className="text-xl font-bold">
            {formatAmount(item.totalValue, company.numberFormat, 2)} {company.homeCurrency}
          </div>
        </div>
      </div>

      {/* Stock Ledger Movements Table */}
      <div className="rounded-lg border bg-card shadow-sm">
        <div className="border-b p-4">
          <h2 className="text-base font-semibold">Perpetual Stock Card Movement Ledger</h2>
          <p className="text-xs text-muted-foreground">Chronological audit trail of all receipts, dispatches, adjustments, and IAS 2 write-downs</p>
        </div>
        {movements.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No stock movements recorded yet for this item.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Movement Type</TableHead>
                <TableHead>Document Reference</TableHead>
                <TableHead className="text-right">Transaction Qty</TableHead>
                <TableHead className="text-right">Unit Cost</TableHead>
                <TableHead className="text-right">Total Cost</TableHead>
                <TableHead className="text-right">On Hand After</TableHead>
                <TableHead className="text-right">Avg Cost After</TableHead>
                <TableHead className="text-right">Carrying Value After</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movements.map((m) => {
                const isIncoming = parseFloat(m.quantity) > 0;
                const isOutgoing = parseFloat(m.quantity) < 0;
                return (
                  <TableRow key={m.id}>
                    <TableCell className="font-mono text-xs">{m.movementDate}</TableCell>
                    <TableCell>
                      <span className="font-medium">{formatMovementType(m.movementType)}</span>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {m.documentType} #{m.documentNo}
                    </TableCell>
                    <TableCell className={`text-right font-medium tabular-nums ${isIncoming ? "text-emerald-600 dark:text-emerald-400" : isOutgoing ? "text-amber-600 dark:text-amber-400" : ""}`}>
                      {isIncoming ? `+${m.quantity}` : m.quantity} {item.unit || ""}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatAmount(m.unitCost, company.numberFormat, 2)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatAmount(m.totalCost, company.numberFormat, 2)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {m.quantityOnHandAfter} {item.unit || ""}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatAmount(m.averageCostAfter, company.numberFormat, 2)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatAmount(m.totalValueAfter, company.numberFormat, 2)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
