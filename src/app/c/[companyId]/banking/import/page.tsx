import { PageHeader } from "@/components/page-header";
import { requireActor, requirePagePermission } from "@/lib/session";
import { loadBankingFormData } from "../form-data";
import { ImportForm } from "./import-form";

export const metadata = { title: "Import bank statement" };

export default async function ImportPage({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ account?: string }> }) {
  const { companyId } = await params;
  const { account } = await searchParams;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "banking.manage");
  const data = await loadBankingFormData(actor);
  return (
    <>
      <PageHeader title="Import bank statement" description="Upload a CSV, OFX or QFX statement. Nothing is posted: imported lines wait in the bank feed for you to match or categorise." />
      <ImportForm
        companyId={companyId}
        accounts={data.statementAccounts}
        initialAccountId={data.statementAccounts.some((a) => a.id === account) ? account! : ""}
        numberFormat={data.company.numberFormat} dateFormat={data.company.dateFormat}
      />
    </>
  );
}
