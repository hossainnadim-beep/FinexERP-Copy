import { PageHeader } from "@/components/page-header";
import { todayISO } from "@/lib/format";
import { requireActor, requirePagePermission } from "@/lib/session";
import { JournalForm } from "../journal-form";
import { loadJournalFormData } from "../journal-data";

export const metadata = { title: "New journal" };

export default async function NewJournalPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const { actor } = await requireActor(companyId);
  requirePagePermission(actor, "journals.manage");
  const { company, accounts, closingDate, customers, vendors, classes, locations } = await loadJournalFormData(actor);
  return (
    <>
      <PageHeader title="New journal entry" />
      <JournalForm
        companyId={companyId}
        documentId={null}
        accounts={accounts}
        customers={customers}
        vendors={vendors}
        classes={classes}
        locations={locations}
        initial={{ date: todayISO(), docNo: "", memo: "", lines: [] }}
        closingDate={closingDate}
        numberFormat={company.numberFormat}
        currency={company.homeCurrency}
        canEdit
        isVoid={false}
      />
    </>
  );
}
