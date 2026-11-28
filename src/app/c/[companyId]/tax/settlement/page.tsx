import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import {
  calculatePeriodSettlement,
  listSettlements,
} from "@/modules/tax/settlement/service";
import { SettlementActionsForm } from "./forms";

export const metadata = { title: "VAT Period Settlement" };

export default async function VatSettlementPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ period?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");

  const currentMonth = new Date().toISOString().slice(0, 7);
  const selectedPeriod = sp.period || currentMonth;

  const [company, summary, historicalSettlements] = await Promise.all([
    getCompany(actor),
    calculatePeriodSettlement(actor, selectedPeriod),
    listSettlements(actor),
  ]);

  const canManage = can(actor.role, "tax.manage");
  const base = `/c/${companyId}/tax/settlement`;

  const netPayableNum = Number(summary.netVatPayable);
  const closingCreditNum = Number(summary.closingTaxCredit);
  const totalChallansNum = Number(summary.totalChallansDeposited);
  const balanceDue = Math.max(0, netPayableNum - totalChallansNum);

  return (
    <>
      <PageHeader
        title="VAT Period Settlement"
        description="Monthly VAT &amp; Tax Settlement Workbench (Bangladesh VAT &amp; SD Act 2012). Output VAT, Input Tax Rebate, Adjustments, and Treasury Challan reconciliation."
      >
        <Link href={`/c/${companyId}/tax/challans`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          Treasury Challans
        </Link>
        <Link href={`/c/${companyId}/tax/mushak/9-1?period=${selectedPeriod}`} className={buttonVariants({ size: "sm" })}>
          View Mushak 9.1 Return
        </Link>
      </PageHeader>

      {/* Period Selector Tabs */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-4">
        <div>
          <div className="text-xs font-medium text-muted-foreground uppercase">Settlement Period</div>
          <div className="text-xl font-bold">
            {selectedPeriod} ({formatISODate(summary.fromDate, company.dateFormat)} to {formatISODate(summary.toDate, company.dateFormat)})
          </div>
        </div>

        <form method="GET" action={base} className="flex items-center gap-2">
          <input
            type="month"
            name="period"
            defaultValue={selectedPeriod}
            className="rounded-md border bg-background px-3 py-1 text-sm shadow-sm"
          />
          <button type="submit" className={buttonVariants({ variant: "secondary", size: "sm" })}>
            Load Period
          </button>
        </form>
      </div>

      {/* Summary KPI Cards */}
      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">Output VAT &amp; SD</div>
          <div className="mt-1 text-2xl font-bold">
            {formatAmount((Number(summary.outputVat) + Number(summary.outputSd)).toFixed(2), company.numberFormat)} {company.homeCurrency}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            VAT: {formatAmount(summary.outputVat, company.numberFormat)} | SD: {formatAmount(summary.outputSd, company.numberFormat)}
          </div>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">Input Tax Rebate</div>
          <div className="mt-1 text-2xl font-bold text-emerald-600">
            {formatAmount(summary.inputRebatableVat, company.numberFormat)} {company.homeCurrency}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">Rebatable input tax from bills</div>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">
            {netPayableNum > 0 ? "Net VAT Payable" : "Closing Tax Credit"}
          </div>
          <div className={`mt-1 text-2xl font-bold ${netPayableNum > 0 ? "text-amber-600" : "text-blue-600"}`}>
            {formatAmount((netPayableNum > 0 ? netPayableNum : closingCreditNum).toFixed(2), company.numberFormat)} {company.homeCurrency}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {netPayableNum > 0 ? "Government treasury payable" : "Carried forward to next month"}
          </div>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">Challans Deposited</div>
          <div className="mt-1 text-2xl font-bold text-emerald-600">
            {formatAmount(totalChallansNum.toFixed(2), company.numberFormat)} {company.homeCurrency}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {balanceDue > 0 ? `Unpaid balance: ${formatAmount(balanceDue.toFixed(2), company.numberFormat)}` : "Fully covered"}
          </div>
        </div>
      </div>

      {/* Main Grid: Breakdown & Finalize */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Settlement Breakdown Table */}
        <div className="rounded-lg border bg-card p-6 lg:col-span-2">
          <div className="flex items-center justify-between pb-4 border-b">
            <div>
              <h3 className="text-base font-semibold">Tax Settlement Computation</h3>
              <p className="text-xs text-muted-foreground">Detailed calculation for monthly return filing</p>
            </div>
            <Badge
              variant={
                summary.status === "SETTLED"
                  ? "default"
                  : summary.status === "FINALIZED"
                  ? "secondary"
                  : "outline"
              }
            >
              {summary.status}
            </Badge>
          </div>

          <div className="mt-4 divide-y text-sm">
            <div className="flex justify-between py-2.5">
              <span>Output VAT (Sales &amp; Supply Invoices)</span>
              <span className="font-semibold">{formatAmount(summary.outputVat, company.numberFormat)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span>Output Supplementary Duty (SD)</span>
              <span className="font-semibold">{formatAmount(summary.outputSd, company.numberFormat)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span>Increasing Adjustments (VDS Deducted from Suppliers)</span>
              <span className="font-semibold text-amber-600">+{formatAmount(summary.increasingAdjustment, company.numberFormat)}</span>
            </div>
            <div className="flex justify-between py-2.5 bg-muted/20 px-2 font-medium">
              <span>Total Output Tax &amp; Increasing Adjustments</span>
              <span>
                {formatAmount(
                  (Number(summary.outputVat) + Number(summary.outputSd) + Number(summary.increasingAdjustment)).toFixed(2),
                  company.numberFormat,
                )}
              </span>
            </div>

            <div className="flex justify-between py-2.5">
              <span>Input VAT Rebate (Purchases &amp; Expenses)</span>
              <span className="font-semibold text-emerald-600">-{formatAmount(summary.inputRebatableVat, company.numberFormat)}</span>
            </div>
            <div className="flex justify-between py-2.5">
              <span>Decreasing Adjustments (VDS Deducted by Customers)</span>
              <span className="font-semibold text-emerald-600">
                -{formatAmount((Number(summary.decreasingAdjustment) - Number(summary.priorTaxCredit)).toFixed(2), company.numberFormat)}
              </span>
            </div>
            <div className="flex justify-between py-2.5">
              <span>Opening Tax Credit Carried Forward from Prior Month</span>
              <span className="font-semibold text-emerald-600">-{formatAmount(summary.priorTaxCredit, company.numberFormat)}</span>
            </div>
            <div className="flex justify-between py-2.5 bg-muted/20 px-2 font-medium">
              <span>Total Deductions &amp; Decreasing Adjustments</span>
              <span>
                {formatAmount(
                  (Number(summary.inputRebatableVat) + Number(summary.decreasingAdjustment)).toFixed(2),
                  company.numberFormat,
                )}
              </span>
            </div>

            <div className="flex justify-between py-3 px-2 text-base font-bold bg-muted/40">
              <span>{netPayableNum > 0 ? "Net VAT Payable to Government" : "Closing Tax Credit (to carry forward)"}</span>
              <span className={netPayableNum > 0 ? "text-amber-600" : "text-blue-600"}>
                {formatAmount((netPayableNum > 0 ? netPayableNum : closingCreditNum).toFixed(2), company.numberFormat)} {company.homeCurrency}
              </span>
            </div>
          </div>

          {/* Linked Treasury Challans */}
          <div className="mt-8">
            <h4 className="text-sm font-semibold mb-2">Deposited Treasury Challans for {selectedPeriod}</h4>
            {summary.challans.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
                No treasury challans recorded for period {selectedPeriod} yet.{" "}
                <Link href={`/c/${companyId}/tax/challans/new`} className="underline text-primary">
                  Record a deposit challan
                </Link>
                .
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Challan No</TableHead>
                    <TableHead>Deposit Date</TableHead>
                    <TableHead>Bank</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right">Amount ({company.homeCurrency})</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summary.challans.map((ch) => (
                    <TableRow key={ch.id}>
                      <TableCell className="font-medium">
                        <Link href={`/c/${companyId}/tax/challans/${ch.id}`} className="underline">
                          {ch.challanNo}
                        </Link>
                      </TableCell>
                      <TableCell>{formatISODate(ch.challanDate, company.dateFormat)}</TableCell>
                      <TableCell>{ch.bankName}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{ch.taxType}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatAmount(ch.amount, company.numberFormat)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </div>

        {/* Action Panel & Historical Settlements */}
        <div className="space-y-6">
          <div className="rounded-lg border bg-card p-6">
            <h3 className="text-base font-semibold mb-2">Settlement Action</h3>
            <p className="text-xs text-muted-foreground mb-4">
              Finalizing the period locks the calculation and creates the settlement journal clearing Output VAT and Input VAT to the VAT Current Account.
            </p>

            {canManage ? (
              <SettlementActionsForm
                companyId={companyId}
                taxPeriod={selectedPeriod}
                initialNotes={summary.notes}
                status={summary.status}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                View-only: Admin or Accountant permissions are required to finalize tax settlements.
              </p>
            )}

            {summary.journalEntryId ? (
              <div className="mt-4 border-t pt-3 text-xs text-muted-foreground">
                Settlement Journal Entry:{" "}
                <Link href={`/c/${companyId}/journals`} className="underline text-primary">
                  View in Journals
                </Link>
              </div>
            ) : null}
          </div>

          {/* Historical Settlements List */}
          <div className="rounded-lg border bg-card p-6">
            <h3 className="text-base font-semibold mb-3">Settlement History</h3>
            {historicalSettlements.length === 0 ? (
              <p className="text-xs text-muted-foreground">No historical tax settlements recorded.</p>
            ) : (
              <ul className="divide-y text-xs">
                {historicalSettlements.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-2">
                    <div>
                      <Link href={`${base}?period=${s.taxPeriod}`} className="font-medium underline hover:text-primary">
                        {s.taxPeriod}
                      </Link>
                      <div className="text-muted-foreground">
                        {Number(s.netVatPayable) > 0
                          ? `Payable: ${formatAmount(s.netVatPayable, company.numberFormat)}`
                          : `Credit: ${formatAmount(s.closingTaxCredit, company.numberFormat)}`}
                      </div>
                    </div>
                    <Badge variant={s.status === "SETTLED" ? "default" : s.status === "FINALIZED" ? "secondary" : "outline"}>
                      {s.status}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
