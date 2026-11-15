import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { AppError } from "@/lib/errors";
import { formatISODate } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getReconciliation } from "@/modules/banking/reconciliation";
import { getCompany } from "@/modules/companies/service";
import { WorkTable } from "./work-table";

export const metadata = { title: "Reconcile" };

export default async function ReconcileWorkPage({ params }: { params: Promise<{ companyId: string; reconciliationId: string }> }) {
  const { companyId, reconciliationId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.reconcile");
  const ws = await getReconciliation(actor, reconciliationId).catch((e) => {
    if (e instanceof AppError && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  if (ws.status === "FINISHED") redirect(`/c/${companyId}/banking/reconcile/report/${ws.id}`);
  const company = await getCompany(actor);
  return (
    <>
      <PageHeader title={`Reconcile ${ws.account.code} ${ws.account.name}`} description={`Statement dated ${formatISODate(ws.statementDate, company.dateFormat)}. Tick what appears on your statement until the difference is 0.00.`} />
      <WorkTable
        companyId={companyId} accountId={ws.account.id} recId={ws.id} items={ws.items} isCard={ws.account.isCard}
        numberFormat={company.numberFormat} dateFormat={company.dateFormat}
        summary={{ endingBalance: ws.endingBalance, beginningBalance: ws.beginningBalance, cleared: ws.cleared, difference: ws.difference, positive: ws.positive, negative: ws.negative }}
      />
    </>
  );
}
