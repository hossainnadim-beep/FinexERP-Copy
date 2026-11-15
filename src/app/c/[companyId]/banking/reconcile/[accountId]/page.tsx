import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { getClosingSettings } from "@/ledger/closing";
import { AppError } from "@/lib/errors";
import { formatAmount, formatISODate } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getReconciliationHome } from "@/modules/banking/reconciliation";
import { getCompany } from "@/modules/companies/service";
import { StartForm, UndoForm } from "../forms";

export const metadata = { title: "Reconcile" };

export default async function ReconcileHomePage({ params, searchParams }: { params: Promise<{ companyId: string; accountId: string }>; searchParams: Promise<{ undone?: string }> }) {
  const { companyId, accountId } = await params;
  const flags = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.reconcile");
  const home = await getReconciliationHome(actor, accountId).catch((e) => {
    if (e instanceof AppError && e.code === "VALIDATION") notFound();
    throw e;
  });
  if (home.inProgressId) redirect(`/c/${companyId}/banking/reconcile/work/${home.inProgressId}`);
  const [company, closing] = await Promise.all([getCompany(actor), getClosingSettings(actor)]);
  const latest = home.history.find((h) => h.id === home.latestFinishedId);
  const base = `/c/${companyId}/banking/reconcile`;
  return (
    <>
      <PageHeader title={`Reconcile ${home.account.code} ${home.account.name}`} description={`Book balance ${formatAmount(home.bookBalance, company.numberFormat)} ${company.homeCurrency}${home.account.isCard ? " owed" : ""}`} />
      {flags.undone ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Reconciliation undone.</p> : null}
      <div className="grid gap-6">
        <StartForm companyId={companyId} accountId={accountId} isCard={home.account.isCard} defaultDate={new Date().toISOString().slice(0, 10)} />
        <section>
          <h2 className="mb-2 text-sm font-medium">History</h2>
          {home.history.length === 0 ? <p className="text-sm text-muted-foreground">Never reconciled.</p> : (
            <div className="max-w-3xl rounded-lg border bg-card" data-testid="rec-history">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-3 py-2">Statement date</th><th className="px-3 py-2 text-right">Ending balance</th><th className="px-3 py-2 text-right">Items</th><th className="px-3 py-2">Status</th><th className="px-3 py-2" /></tr></thead>
                <tbody>
                  {home.history.map((h) => (
                    <tr key={h.id} className="border-b last:border-0">
                      <td className="px-3 py-1.5">{formatISODate(h.statementDate, company.dateFormat)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(h.endingBalance, company.numberFormat)}</td>
                      <td className="px-3 py-1.5 text-right">{h.items}</td>
                      <td className="px-3 py-1.5"><Badge variant="secondary">{h.status === "FINISHED" ? "Finished" : "In progress"}</Badge></td>
                      <td className="px-3 py-1.5"><Link className="underline" href={`${base}/report/${h.id}`}>Report</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {latest ? <UndoForm companyId={companyId} accountId={accountId} recId={latest.id} closingDate={closing.closingDate} statementDate={latest.statementDate} /> : null}
      </div>
    </>
  );
}
