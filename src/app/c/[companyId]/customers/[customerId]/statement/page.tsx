import Link from "next/link";
import { notFound } from "next/navigation";
import { IntegrityPanel } from "@/components/integrity-panel";
import { PageHeader } from "@/components/page-header";
import { ReportHeader } from "@/components/report-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate, todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { DOC_LABEL } from "@/modules/sales/common";
import { getCustomerStatement } from "@/reports/receivables";

export const metadata = { title: "Customer statement" };

export default async function StatementPage({
  params, searchParams,
}: { params: Promise<{ companyId: string; customerId: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const { companyId, customerId } = await params;
  const sp = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  const to = sp.to || todayISO();
  const from = sp.from || `${to.slice(0, 7)}-01`;
  let st: Awaited<ReturnType<typeof getCustomerStatement>> | null = null;
  let failure: IntegrityError | null = null;
  let error: string | null = null;
  try {
    st = await getCustomerStatement(actor, customerId, from, to);
  } catch (e) {
    if (e instanceof IntegrityError) failure = e;
    else if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    else if (e instanceof AppError) error = e.message;
    else throw e;
  }
  const money = (v: string) => (v ? formatAmount(v, company.numberFormat) : "");
  const date = (v: string) => formatISODate(v, company.dateFormat);
  return (
    <>
      <PageHeader title="Customer statement">
        <form className="flex items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">From<Input type="date" name="from" defaultValue={from} className="h-8 w-40" /></label>
          <label className="grid gap-1 text-xs text-muted-foreground">To<Input type="date" name="to" defaultValue={to} className="h-8 w-40" /></label>
          <Button type="submit" variant="outline" size="sm">Run</Button>
        </form>
      </PageHeader>
      {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      {failure ? <IntegrityPanel result={failure.result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} blockedReport="The statement" /> : null}
      {st ? (
        <div className="max-w-4xl rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title={`Statement – ${st.customer.name}`} period={`${date(st.from)} to ${date(st.to)}`} basis="Balance forward" />
          {st.customer.billingAddress ? <p className="mb-3 text-sm text-muted-foreground">{st.customer.billingAddress}</p> : null}
          <table className="w-full text-sm" data-testid="statement">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-1.5">Date</th><th className="py-1.5">Transaction</th>
                <th className="py-1.5 text-right">Amount</th><th className="py-1.5 text-right">Payment / credit</th><th className="py-1.5 text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b text-muted-foreground">
                <td className="py-1">{date(st.from)}</td><td className="py-1">Balance forward</td><td /><td />
                <td className="py-1 text-right tabular-nums">{money(st.opening)}</td>
              </tr>
              {st.lines.map((l, i) => (
                <tr key={i} className="border-b">
                  <td className="py-1">{date(l.date)}</td>
                  <td className="py-1">
                    <Link className="hover:underline" href={l.type === "JOURNAL" ? `/c/${companyId}/journals/${l.documentId}` : `/c/${companyId}/sales/${l.documentId}`}>
                      {DOC_LABEL[l.type]} {l.docNo}
                    </Link>
                    {l.isReversal ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">Reversal</span> : null}
                  </td>
                  <td className="py-1 text-right tabular-nums">{money(l.charge)}</td>
                  <td className="py-1 text-right tabular-nums">{money(l.credit)}</td>
                  <td className="py-1 text-right tabular-nums">{money(l.balance)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold"><td /><td className="py-2">Amount due</td><td /><td /><td className="py-2 text-right tabular-nums" data-testid="statement-closing">{money(st.closing)}</td></tr>
            </tfoot>
          </table>
        </div>
      ) : null}
    </>
  );
}
