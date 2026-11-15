import { notFound } from "next/navigation";
import { LedgerEntries } from "@/components/ledger-entries";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { AppError } from "@/lib/errors";
import { can } from "@/lib/rbac";
import { requireActor, requirePagePermission } from "@/lib/session";
import { getTransfer } from "@/modules/banking/transfers";
import { loadBankingFormData } from "../../form-data";
import { TransferForm } from "../../transfer-form";

export const metadata = { title: "Transfer" };

export default async function TransferPage({ params, searchParams }: { params: Promise<{ companyId: string; documentId: string }>; searchParams: Promise<{ saved?: string; voided?: string }> }) {
  const { companyId, documentId } = await params;
  const flags = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.view");
  const d = await getTransfer(actor, documentId).catch((e) => {
    if (e instanceof AppError && (e.code === "NOT_FOUND" || e.code === "VALIDATION")) notFound();
    throw e;
  });
  const data = await loadBankingFormData(actor, [d.fromAccountId, d.toAccountId]);
  const isVoid = d.status === "VOID";
  return (
    <>
      <PageHeader title={`Transfer ${d.docNo}`} description={`${d.from} → ${d.to}`}>
        <Badge variant={isVoid ? "outline" : "secondary"} data-testid="doc-status">{isVoid ? "Void" : "Posted"}</Badge>
      </PageHeader>
      {flags.saved ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Saved and posted to the ledger.</p> : null}
      {flags.voided ? <p role="status" className="mb-4 max-w-3xl rounded-md border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Voided. A reversing entry was posted.</p> : null}
      <TransferForm
        companyId={companyId} documentId={d.id} canEdit={can(actor.role, "banking.manage")} isVoid={isVoid}
        lockedReason={d.reconciled && !isVoid ? "This transfer is part of a bank reconciliation. Undo the reconciliation to change it." : null}
        initial={{ fromAccountId: d.fromAccountId, toAccountId: d.toAccountId, date: d.date, docNo: d.docNo, amount: d.amount, referenceNo: d.referenceNo ?? "", memo: d.memo ?? "" }}
        accounts={data.statementAccounts} closingDate={data.closingDate} currency={data.company.homeCurrency}
      />
      <h2 className="mt-8 mb-2 text-sm font-medium">Ledger entries</h2>
      <LedgerEntries entries={d.entries} numberFormat={data.company.numberFormat} dateFormat={data.company.dateFormat} />
    </>
  );
}
