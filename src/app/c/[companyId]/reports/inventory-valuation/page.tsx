import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatAmount } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { getInventoryValuationSummary } from "@/reports/inventory/valuation-summary";

export const metadata = { title: "Inventory Valuation Summary" };

export default async function InventoryValuationReportPage({
  params,
}: {
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");

  const [company, report] = await Promise.all([
    getCompany(actor),
    getInventoryValuationSummary(actor),
  ]);

  return (
    <div className="grid gap-6">
      <PageHeader title="IAS 2 Inventory Valuation Summary &amp; Reconciliation">
        <Link href={`/c/${companyId}/inventory`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          &larr; Inventory Dashboard
        </Link>
      </PageHeader>

      {/* Perpetual Reconciliation Card */}
      <div className="grid gap-4 rounded-xl border bg-card p-5 shadow-sm sm:grid-cols-4">
        <div>
          <span className="text-xs text-muted-foreground uppercase">Inventory Subledger Valuation</span>
          <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400">
            {formatAmount(report.totalSubledgerValuation, company.numberFormat, 2)} {company.homeCurrency}
          </div>
          <span className="text-xs text-muted-foreground">Sum of perpetual stock cards</span>
        </div>

        <div>
          <span className="text-xs text-muted-foreground uppercase">General Ledger Asset (1300)</span>
          <div className="text-xl font-bold">
            {formatAmount(report.generalLedgerAssetBalance, company.numberFormat, 2)} {company.homeCurrency}
          </div>
          <span className="text-xs text-muted-foreground">Control account carrying balance</span>
        </div>

        <div>
          <span className="text-xs text-muted-foreground uppercase">Reconciliation Variance</span>
          <div className="text-xl font-bold">
            {formatAmount(report.variance, company.numberFormat, 2)} {company.homeCurrency}
          </div>
          <span className="text-xs text-muted-foreground">Subledger minus GL control</span>
        </div>

        <div>
          <span className="text-xs text-muted-foreground uppercase">IAS 2 Audit Status</span>
          <div className="mt-1">
            {report.isReconciled ? (
              <Badge className="bg-emerald-600 hover:bg-emerald-700">Fully Reconciled (0 Variance)</Badge>
            ) : (
              <Badge variant="destructive">Variance Detected</Badge>
            )}
          </div>
        </div>
      </div>

      {/* Valuation Details Table */}
      <div className="rounded-lg border bg-card shadow-sm">
        <div className="border-b p-4">
          <h2 className="text-base font-semibold">Valuation by Inventory Item</h2>
          <p className="text-xs text-muted-foreground">Individual inventory assets valued under IAS 2 (Moving Weighted Average / FIFO)</p>
        </div>
        {report.rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            No tracked inventory items found.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item Name</TableHead>
                <TableHead>SKU</TableHead>
                <TableHead>Asset Account</TableHead>
                <TableHead>Formula</TableHead>
                <TableHead className="text-right">Quantity On Hand</TableHead>
                <TableHead className="text-right">Average Unit Cost</TableHead>
                <TableHead className="text-right">Total Valuation</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((r) => (
                <TableRow key={r.itemId}>
                  <TableCell>
                    <Link href={`/c/${companyId}/inventory/${r.itemId}`} className="font-medium text-emerald-700 hover:underline dark:text-emerald-400">
                      {r.name}
                    </Link>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{r.sku || "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {r.assetAccountCode} {r.assetAccountName}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="font-mono text-xs">
                      {r.costingMethod === "FIFO" ? "FIFO" : "Weighted Avg"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums">
                    {r.quantityOnHand} {r.unit || ""}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(r.averageCost, company.numberFormat, 2)}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatAmount(r.totalValuation, company.numberFormat, 2)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="bg-muted/40 font-bold">
                <TableCell colSpan={6} className="text-right font-bold">
                  Total Inventory Asset Valuation:
                </TableCell>
                <TableCell className="text-right font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatAmount(report.totalSubledgerValuation, company.numberFormat, 2)} {company.homeCurrency}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
