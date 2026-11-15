import { notFound } from "next/navigation";
import { LedgerEntries } from "@/components/ledger-entries";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { AppError } from "@/lib/errors";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getDeposit, listUndepositedFunds } from "@/modules/banking/deposits";
import { DepositForm } from "../../deposit-form";
import { loadBankingFormData } from "../../form-data";

export const metadata = { title: "Bank deposit" };

export default async function DepositPage({ params, searchParams }: { params: Promise<{ companyId: string; documentId: string }>; searchParams: Promise<{ saved?: string; voided?: string }> }) {
  const { companyId, documentId } = await params;
  const flags = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.view");
  const d = await getDeposit(actor, documentId).catch((e) => {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "VALIDATION")) notFound();
    throw e;
  });
  const [data, undeposited] = await Promise.all([
    loadBankingFormData(actor, [d.accountId, ...d.otherLines.map((l) => l.accountId)]),
    listUndepositedFunds(actor, d.id),
  ]);
  const isVoid = d.status === "VOID";
  return (
    <>
      <PageHeader title={`Bank deposit ${d.docNo}`} description={d.account}>
        <Badge variant={isVoid ? "outline" : "secondary"} data-testid="doc-status">{isVoid ? "Void" : "Posted"}</Badge>
      </PageHeader>
      {flags.saved ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Saved and posted to the ledger.</p> : null}
      {flags.voided ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Voided. A reversing entry was posted and the payments are back in Undeposited Funds.</p> : null}
      <DepositForm
        companyId={companyId} documentId={d.id} canEdit={can(actor.role, "banking.manage")} isVoid={isVoid}
        lockedReason={d.reconciled && !isVoid ? "This deposit is part of a bank reconciliation. Undo the reconciliation to change it." : null}
        initial={{
          accountId: d.accountId, date: d.date, docNo: d.docNo, referenceNo: d.referenceNo ?? "", memo: d.memo ?? "",
          documentIds: d.payments.map((p) => p.id),
          otherLines: d.otherLines.map((l) => ({ accountId: l.accountId, description: l.description ?? "", amount: l.amount })),
        }}
        undeposited={isVoid ? [] : undeposited} bankAccounts={data.bankAccounts} lineAccounts={data.lineAccounts}
        closingDate={data.closingDate} numberFormat={data.company.numberFormat} dateFormat={data.company.dateFormat} currency={data.company.homeCurrency}
      />
      <h2 className="mt-8 mb-2 text-sm font-medium">Ledger entries</h2>
      <LedgerEntries entries={d.entries} numberFormat={data.company.numberFormat} dateFormat={data.company.dateFormat} />
    </>
  );
}
