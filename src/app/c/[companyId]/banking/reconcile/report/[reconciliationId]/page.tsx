import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { IntegrityPanel } from "@/components/integrity-panel";
import { IntegrityError } from "@/ledger/integrity";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getCompany } from "@/modules/companies/service";
import { getReconciliationReport, type ReconRow } from "@/reports/reconciliation";

export const metadata = { title: "Reconciliation report" };

export default async function ReconciliationReportPage({ params, searchParams }: { params: Promise<{ companyId: string; reconciliationId: string }>; searchParams: Promise<{ finished?: string }> }) {
  const { companyId, reconciliationId } = await params;
  const flags = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "reports.view");
  const company = await getCompany(actor);
  let rep;
  try {
    rep = await getReconciliationReport(actor, reconciliationId);
  } catch (e) {
    if (e instanceof IntegrityError) return <IntegrityPanel result={e.result} companyId={companyId} numberFormat={company.numberFormat} dateFormat={company.dateFormat} blockedReport="The reconciliation report" />;
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "VALIDATION")) notFound();
    throw e;
  }
  const fmt = (v: string) => formatAmount(v, company.numberFormat);
  const date = (v: string) => formatISODate(v, company.dateFormat);
  const table = (title: string, rows: ReconRow[], testId: string) => (
    <section className="max-w-4xl" data-testid={testId}>
      <h2 className="mb-1 text-sm font-medium">{title}</h2>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
        <div className="rounded-lg border bg-card"><table className="w-full text-sm"><tbody>
          {rows.map((r, i) => <tr key={i} className="border-b last:border-0"><td className="w-28 px-3 py-1.5">{date(r.date)}</td><td className="px-3 py-1.5">{r.label}</td><td className="px-3 py-1.5">{r.party}</td><td className="px-3 py-1.5">{r.referenceNo}</td><td className="px-3 py-1.5 text-right tabular-nums">{fmt(r.amount)}</td></tr>)}
        </tbody></table></div>
      )}
    </section>
  );
  return (
    <>
      <PageHeader title={`Reconciliation report: ${rep.account.label}`} description={`Statement date ${date(rep.statementDate)} · ${rep.status === "FINISHED" ? "Reconciled" : "In progress"} · management report`}>
        <Link className="text-sm underline" href={`/c/${companyId}/banking/reconcile/${rep.account.id}`}>Back to reconcile</Link>
      </PageHeader>
      {flags.finished ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Reconciliation finished.</p> : null}
      <div className="grid gap-6">
        <section className="grid max-w-xl gap-1 rounded-lg border bg-card p-4 text-sm" data-testid="rec-report-summary">
          <h2 className="mb-1 font-medium">Summary</h2>
          <R k="Statement beginning balance" v={fmt(rep.beginningBalance)} />
          <R k={`${rep.clearedPositive.count} ${rep.account.isCard ? "charges" : "deposits"} cleared`} v={fmt(rep.clearedPositive.total)} />
          <R k={`${rep.clearedNegative.count} ${rep.account.isCard ? "payments" : "cheques and payments"} cleared`} v={`−${fmt(rep.clearedNegative.total)}`} />
          <R k="Cleared balance" v={fmt(rep.clearedBalance)} bold />
          <R k="Statement ending balance" v={fmt(rep.statementEndingBalance)} />
          <R k="Difference" v={fmt(rep.difference)} bold />
          <R k="Uncleared transactions as at the statement date" v={fmt(rep.unclearedTotal)} />
          <R k="Register balance as at the statement date" v={fmt(rep.registerBalance)} bold />
        </section>
        {table("Cleared transactions", rep.cleared, "rec-cleared")}
        {table("Uncleared transactions as at the statement date", rep.uncleared, "rec-uncleared")}
      </div>
    </>
  );
}
const R = ({ k, v, bold }: { k: string; v: string; bold?: boolean }) => <div className={`flex justify-between ${bold ? "border-t pt-1 font-medium" : ""}`}><span>{k}</span><span className="tabular-nums">{v}</span></div>;
