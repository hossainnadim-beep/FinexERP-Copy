import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { DocumentType } from "@/generated/prisma/client";
import { formatAmount, formatISODate } from "@/lib/format";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { cn } from "@/lib/utils";
import { getCompany } from "@/modules/companies/service";
import { listSalesDocuments, SALES_TYPES } from "@/modules/sales/queries";
import { FILTERS, NEW_KINDS, statusLabel } from "./labels";

export const metadata = { title: "Sales" };

export default async function SalesPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ type?: string }> }) {
  const { companyId } = await params;
  const typeParam = (await searchParams).type ?? "";
  const type = (SALES_TYPES as string[]).includes(typeParam) ? (typeParam as DocumentType) : undefined;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "sales.view");
  const [company, docs] = await Promise.all([getCompany(actor), listSalesDocuments(actor, { type })]);
  const base = `/c/${companyId}/sales`;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <PageHeader title="Sales" description="Invoices, payments, receipts, credit notes, refunds and estimates.">
        {can(actor.role, "sales.manage")
          ? NEW_KINDS.map(([kind, label], i) => (
              <Link key={kind} href={`${base}/new/${kind}`} className={buttonVariants({ size: "sm", variant: i === 0 ? "default" : "outline" })}>{label}</Link>
            ))
          : null}
      </PageHeader>
      <nav className="mb-3 flex flex-wrap gap-1" aria-label="Filter">
        {FILTERS.map(([value, label]) => (
          <Link key={value} href={value ? `${base}?type=${value}` : base}
            className={cn("rounded-md px-2.5 py-1 text-sm", (type ?? "") === value ? "bg-emerald-700 text-white" : "text-muted-foreground hover:bg-muted")}>
            {label}
          </Link>
        ))}
      </nav>
      {docs.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">No sales transactions yet.</p>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">Date</TableHead>
                <TableHead className="w-32">Type</TableHead>
                <TableHead className="w-20">No.</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead className="w-28">Due date</TableHead>
                <TableHead className="text-right">Total ({company.homeCurrency})</TableHead>
                <TableHead className="text-right">Open balance</TableHead>
                <TableHead className="w-28">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {docs.map((d) => (
                <TableRow key={d.id} className={d.status === "VOID" ? "text-muted-foreground" : ""} data-testid={`doc-${d.type}-${d.docNo}`}>
                  <TableCell>{formatISODate(d.date, company.dateFormat)}</TableCell>
                  <TableCell>{d.typeLabel}</TableCell>
                  <TableCell><Link href={`${base}/${d.id}`} className="font-medium hover:underline">{d.docNo}</Link></TableCell>
                  <TableCell>{d.customer}</TableCell>
                  <TableCell>{d.dueDate && d.type === "INVOICE" ? formatISODate(d.dueDate, company.dateFormat) : ""}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatAmount(d.total, company.numberFormat)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {["INVOICE", "PAYMENT", "CREDIT_NOTE"].includes(d.type) && d.status === "POSTED" ? formatAmount(d.balance, company.numberFormat) : ""}
                  </TableCell>
                  <TableCell><Badge variant={d.status === "VOID" ? "outline" : "secondary"}>{statusLabel(d, today)}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
