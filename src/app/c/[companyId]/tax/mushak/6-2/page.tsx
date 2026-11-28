import Link from "next/link";
import { PageHeader } from "@/components/page-header";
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
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { getMushak62SalesRegister } from "@/modules/tax/mushak/service";

export const metadata = { title: "Mushak 6.2 Sales Register" };

export default async function Mushak62Page({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { companyId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "tax.view");

  const [company, data] = await Promise.all([
    getCompany(actor),
    getMushak62SalesRegister(actor, {
      fromDate: sp.from || undefined,
      toDate: sp.to || undefined,
    }),
  ]);

  const base = `/c/${companyId}/tax/mushak/6-2`;

  return (
    <>
      <PageHeader
        title="Mushak 6.2: Sales Register (বিক্রয় হিসাব পুস্তক)"
        description="Statutory register of sales and supplies under Rule 40(1) of VAT & SD Act 2012."
      >
        <Link href={`/c/${companyId}/tax/mushak`} className={buttonVariants({ variant: "outline", size: "sm" })}>
          Mushak Hub
        </Link>
        <button
          type="button"
          className={buttonVariants({ size: "sm" })}
          onClick={() => window.print()}
        >
          Print Register
        </button>
      </PageHeader>

      {/* Filter and Date Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-4 print:hidden">
        <form method="GET" action={base} className="flex flex-wrap items-center gap-3 text-sm">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">From:</span>
            <input
              type="date"
              name="from"
              defaultValue={sp.from || ""}
              className="rounded-md border bg-background px-2.5 py-1 text-xs"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">To:</span>
            <input
              type="date"
              name="to"
              defaultValue={sp.to || ""}
              className="rounded-md border bg-background px-2.5 py-1 text-xs"
            />
          </div>
          <button type="submit" className={buttonVariants({ variant: "secondary", size: "xs" })}>
            Filter
          </button>
          {(sp.from || sp.to) && (
            <Link href={base} className={buttonVariants({ variant: "ghost", size: "xs" })}>
              Clear
            </Link>
          )}
        </form>

        <div className="text-xs text-muted-foreground">
          Showing {data.entries.length} line item(s)
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="mb-6 grid gap-4 sm:grid-cols-4 print:hidden">
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">Total Sales Value</div>
          <div className="mt-1 text-xl font-bold">
            {formatAmount(data.totals.net, company.numberFormat)} {company.homeCurrency}
          </div>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">Output SD</div>
          <div className="mt-1 text-xl font-bold">
            {formatAmount(data.totals.sd, company.numberFormat)} {company.homeCurrency}
          </div>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">Output VAT</div>
          <div className="mt-1 text-xl font-bold text-emerald-600">
            {formatAmount(data.totals.vat, company.numberFormat)} {company.homeCurrency}
          </div>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <div className="text-xs font-medium text-muted-foreground uppercase">Grand Total (Inclusive)</div>
          <div className="mt-1 text-xl font-bold">
            {formatAmount(data.totals.grandTotal, company.numberFormat)} {company.homeCurrency}
          </div>
        </div>
      </div>

      {/* Printable Register Table */}
      <div className="rounded-lg border bg-card shadow-sm print:border-none print:shadow-none">
        <div className="hidden border-b p-4 text-center print:block">
          <h2 className="text-base font-bold uppercase">Form Mushak-6.2: Sales Register</h2>
          <div className="text-xs">{data.company.name} · BIN: {data.company.bin}</div>
        </div>

        {data.entries.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            No sales records found for the selected period.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 text-center">SL</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Invoice / Mushak 6.3 No</TableHead>
                <TableHead>Buyer Name &amp; BIN</TableHead>
                <TableHead>Description of Goods / Services</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Net Value</TableHead>
                <TableHead className="text-right">SD</TableHead>
                <TableHead className="text-right">VAT</TableHead>
                <TableHead className="text-right">Total Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.entries.map((e) => (
                <TableRow key={e.sl}>
                  <TableCell className="text-center text-xs">{e.sl}</TableCell>
                  <TableCell className="text-xs">{formatISODate(e.date, company.dateFormat)}</TableCell>
                  <TableCell className="font-medium text-xs">{e.invoiceNo}</TableCell>
                  <TableCell className="text-xs">
                    <div>{e.customerName}</div>
                    <div className="font-mono text-[0.7rem] text-muted-foreground">{e.customerBin}</div>
                  </TableCell>
                  <TableCell className="text-xs">{e.itemDescription}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{e.quantity}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{formatAmount(e.netValue, company.numberFormat)}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{formatAmount(e.sdAmount, company.numberFormat)}</TableCell>
                  <TableCell className="text-right text-xs font-mono">{formatAmount(e.vatAmount, company.numberFormat)}</TableCell>
                  <TableCell className="text-right text-xs font-mono font-medium">
                    {formatAmount(e.totalAmount, company.numberFormat)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </>
  );
}
