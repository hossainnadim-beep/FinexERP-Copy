import Link from "next/link";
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
import { AGEING_BUCKETS, getArAgeing } from "@/reports/receivables";

export const metadata = { title: "Accounts receivable ageing" };

export default async function ArAgeingPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ asOf?: string }> }) {
  const { companyId } = await params;
  const asOf = (await searchParams).asOf || todayISO();
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  let report: Awaited<ReturnType<typeof getArAgeing>> | null = null;
  let failure: IntegrityError | null = null;
  let error: string | null = null;
  try {
    report = await getArAgeing(actor, asOf);
  } catch (e) {
    if (e instanceof IntegrityError) failure = e;
    else if (e instanceof AppError) error = e.message;
    else throw e;
  }
  const money = (v: string) => (v === "0.00" ? "" : formatAmount(v, company.numberFormat));
  const link = (type: string, id: string) => (type === "JOURNAL" ? `/c/${companyId}/journals/${id}` : `/c/${companyId}/sales/${id}`);
  return (
    <>
      <PageHeader title="Accounts receivable ageing">
        <form className="flex items-end gap-2" method="get">
          <label className="grid gap-1 text-xs text-muted-foreground">As at<Input type="date" name="asOf" defaultValue={asOf} className="h-8 w-40" /></label>
          <Button type="submit" variant="outline" size="sm">Run report</Button>
        </form>
      </PageHeader>
      {error ? <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      {failure ? <IntegrityPanel result={failure.result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} blockedReport="The ageing report" /> : null}
      {report ? (
        <div className="rounded-lg border bg-card p-5">
          <ReportHeader company={company.name} title="Accounts Receivable Ageing Summary" period={`As at ${formatISODate(asOf, company.dateFormat)}`} basis="Open items (by days past due)" />
          {report.rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No open receivables.</p>
          ) : (
            <table className="w-full text-sm" data-testid="ar-ageing">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2">Customer</th>
                  {AGEING_BUCKETS.map((b) => <th key={b} className="py-2 text-right">{b}</th>)}
                  <th className="py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.customerId} className="border-b align-top" data-testid={`ageing-${r.customerName}`}>
                    <td className="py-1.5">
                      <details>
                        <summary className="cursor-pointer">{r.customerName}</summary>
                        <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">
                          {r.items.map((i) => (
                            <li key={i.documentId}>
                              <Link className="underline" href={link(i.type, i.documentId)}>{DOC_LABEL[i.type]} {i.docNo}</Link>
                              {" "}dated {formatISODate(i.date, company.dateFormat)}, due {formatISODate(i.dueDate, company.dateFormat)}
                              {i.daysPastDue ? `, ${i.daysPastDue} days past due` : ""}: {formatAmount(i.open, company.numberFormat)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </td>
                    {r.buckets.map((b, i) => <td key={i} className="py-1.5 text-right tabular-nums">{money(b)}</td>)}
                    <td className="py-1.5 text-right font-medium tabular-nums">{money(r.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 font-semibold">
                  <td className="py-2">Total</td>
                  {report.totals.map((t, i) => <td key={i} className="py-2 text-right tabular-nums">{money(t)}</td>)}
                  <td className="py-2 text-right tabular-nums" data-testid="ageing-total">{formatAmount(report.total, company.numberFormat)}</td>
                </tr>
              </tfoot>
            </table>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            Agrees to the Accounts Receivable control account balance of {formatAmount(report.controlBalance, company.numberFormat)} (checked before the report is produced). Credits are aged by their date.
          </p>
        </div>
      ) : null}
    </>
  );
}
